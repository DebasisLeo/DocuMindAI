import json
import os
import tempfile
import uuid
from pathlib import Path
from rq import get_current_job
from sqlalchemy.orm import Session
from app.database import SessionLocal
from app.models import Document, ChatMessage
from services.rag_service import index_pdf, answer_question
from services.storage_service import download_to_temp


def _update_job_meta(**values):
    job = get_current_job()
    if job:
        job.meta.update(values)
        job.save_meta()


def index_document_task(document_id: str, owner_id: str, stored_path: str):
    db: Session = SessionLocal()
    temp_path = None
    try:
        document = db.get(Document, document_id)
        if document is None or document.owner_id != owner_id:
            raise ValueError("Document not found")
        document.status, document.error = "processing", None
        original_filename = document.filename
        db.commit()
        _update_job_meta(document_id=document_id, owner_id=owner_id, stage="downloading", progress=2)
        temp_path = download_to_temp(stored_path)

        def report(indexed: int, total: int):
            progress = min(95, 5 + int(indexed / max(total, 1) * 90))
            _update_job_meta(stage="embedding_and_indexing", progress=progress, indexed_chunks=indexed, total_chunks=total)

        count = index_pdf(temp_path, document_id, owner_id, progress=report, source_filename=original_filename)
        document.status, document.chunk_count, document.error = "completed", count, None
        db.commit()
        _update_job_meta(stage="completed", progress=100, document_id=document_id, owner_id=owner_id)
        return {"document_id": document_id, "status": "completed", "chunks": count}
    except Exception as exc:
        db.rollback()
        document = db.get(Document, document_id)
        if document is not None and document.owner_id == owner_id:
            document.status, document.error = "failed", str(exc)[:2000]
            db.commit()
        _update_job_meta(stage="failed", error=str(exc)[:1000], document_id=document_id, owner_id=owner_id)
        raise
    finally:
        if temp_path and temp_path != stored_path:
            Path(temp_path).unlink(missing_ok=True)
        db.close()


def process_query_task(query: str, document_id: str, owner_id: str):
    db: Session = SessionLocal()
    try:
        document = db.get(Document, document_id)
        if document is None or document.owner_id != owner_id:
            raise ValueError("Document not found")
        if document.status != "completed":
            raise ValueError("Document indexing is not completed")
        _update_job_meta(document_id=document_id, owner_id=owner_id, stage="retrieving", progress=10)
        previous = (
            db.query(ChatMessage)
            .filter(ChatMessage.document_id == document_id, ChatMessage.owner_id == owner_id)
            .order_by(ChatMessage.created_at.desc())
            .limit(6).all()
        )
        history = [{"role": item.role, "content": item.content} for item in reversed(previous)]
        user_message = ChatMessage(id=str(uuid.uuid4()), document_id=document_id, owner_id=owner_id, role="user", content=query)
        db.add(user_message)
        db.commit()
        result = answer_question(query, document_id, owner_id, history)
        assistant_message = ChatMessage(
            id=str(uuid.uuid4()), document_id=document_id, owner_id=owner_id,
            role="assistant", content=result["answer"], sources_json=json.dumps(result["sources"]),
        )
        db.add(assistant_message)
        db.commit()
        _update_job_meta(stage="completed", progress=100, document_id=document_id, owner_id=owner_id)
        return result
    except Exception as exc:
        db.rollback()
        _update_job_meta(stage="failed", error=str(exc)[:1000], document_id=document_id, owner_id=owner_id)
        raise
    finally:
        db.close()
