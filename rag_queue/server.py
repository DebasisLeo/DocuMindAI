import json
import uuid
from pathlib import Path
from typing import Iterator

from fastapi import FastAPI, Depends, HTTPException, UploadFile, File, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy.orm import Session
from sqlalchemy.exc import IntegrityError
from rq import Retry
from rq.job import Job
from rq.exceptions import NoSuchJobError
from pypdf import PdfReader
from io import BytesIO

from app.config import settings
from app.database import Base, engine, get_db, SessionLocal
from app.models import User, Document, ChatMessage
from app.security import hash_password, verify_password, create_access_token
from app.dependencies import get_current_user
from client.rq_client import queue, redis_conn
from queues.tasks import index_document_task, process_query_task
from services.rag_service import delete_document_vectors, stream_answer_question
from services.storage_service import store_pdf, delete_stored_pdf

Base.metadata.create_all(bind=engine)
Path(settings.upload_dir).mkdir(parents=True, exist_ok=True)

app = FastAPI(
    title="PDF RAG API",
    description="Multi-user asynchronous PDF RAG application",
    version="3.0.0",
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.allowed_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)


class AuthPayload(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)


class ChatPayload(BaseModel):
    query: str = Field(min_length=1, max_length=8000)


def _enqueue_owned_job(func, args: tuple, document_id: str, owner_id: str, job_type: str, **options):
    # Pass metadata atomically at enqueue time to avoid a fast worker racing
    # the API process and overwriting its progress metadata.
    return queue.enqueue_call(
        func=func,
        args=args,
        kwargs={},
        meta={"document_id": document_id, "owner_id": owner_id, "job_type": job_type, "progress": 0, "stage": "queued"},
        **options,
    )


def _owned_document(db: Session, document_id: str, owner_id: str) -> Document:
    document = db.get(Document, document_id)
    if document is None or document.owner_id != owner_id:
        raise HTTPException(status_code=404, detail="Document not found")
    return document


@app.get("/")
def root():
    return {"name": "PDF RAG API", "status": "running", "docs": "/docs"}


@app.get("/health")
def health():
    try:
        redis_conn.ping()
        queue_health = "ok"
    except Exception:
        queue_health = "unavailable"
    return {"status": "ok", "queue": queue_health}


@app.post("/auth/register")
def register(payload: AuthPayload, db: Session = Depends(get_db)):
    email = payload.email.lower()
    user = User(id=str(uuid.uuid4()), email=email, password_hash=hash_password(payload.password))
    db.add(user)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="An account with this email already exists")
    return {"access_token": create_access_token(user.id), "token_type": "bearer", "user": {"id": user.id, "email": user.email}}


@app.get("/auth/me")
def me(current_user: User = Depends(get_current_user)):
    return {"id": current_user.id, "email": current_user.email}


@app.post("/auth/login")
def login(payload: AuthPayload, db: Session = Depends(get_db)):
    user = db.query(User).filter(User.email == payload.email.lower()).first()
    if user is None or not verify_password(payload.password, user.password_hash):
        raise HTTPException(status_code=401, detail="Incorrect email or password")
    return {"access_token": create_access_token(user.id), "token_type": "bearer", "user": {"id": user.id, "email": user.email}}


@app.post("/documents/upload", status_code=202)
async def upload_pdf(
    file: UploadFile = File(...),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    filename = Path(file.filename or "document.pdf").name[:255]
    if not filename.lower().endswith(".pdf"):
        raise HTTPException(status_code=400, detail="Only PDF files are allowed")
    content = await file.read(settings.max_upload_mb * 1024 * 1024 + 1)
    await file.close()
    if not content:
        raise HTTPException(status_code=400, detail="Uploaded file is empty")
    if len(content) > settings.max_upload_mb * 1024 * 1024:
        raise HTTPException(status_code=413, detail=f"Maximum file size is {settings.max_upload_mb} MB")
    if not content.startswith(b"%PDF-"):
        raise HTTPException(status_code=400, detail="The uploaded file is not a valid PDF")
    try:
        reader = PdfReader(BytesIO(content), strict=True)
        if len(reader.pages) == 0:
            raise ValueError("PDF contains no pages")
    except Exception:
        raise HTTPException(status_code=400, detail="PDF is corrupted, encrypted, or unreadable")

    document_id = str(uuid.uuid4())
    try:
        stored_path = store_pdf(current_user.id, document_id, filename, content)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Could not store uploaded PDF: {str(exc)[:300]}")
    document = Document(
        id=document_id, owner_id=current_user.id, filename=filename,
        stored_path=stored_path, status="queued",
    )
    db.add(document)
    db.commit()
    try:
        job = _enqueue_owned_job(
            index_document_task, (document_id, current_user.id, stored_path),
            document_id, current_user.id, "index",
            timeout=1800, result_ttl=86400, failure_ttl=604800,
            retry=Retry(max=2),
        )
    except Exception as exc:
        document.status, document.error = "failed", "Queue is unavailable. Please retry the upload."
        db.commit()
        raise HTTPException(status_code=503, detail=f"Could not queue indexing job: {str(exc)[:300]}")
    return {"document_id": document_id, "job_id": job.id, "status": "queued", "filename": filename}


@app.get("/documents")
def list_documents(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    docs = db.query(Document).filter(Document.owner_id == current_user.id).order_by(Document.created_at.desc()).all()
    return [{
        "document_id": d.id, "filename": d.filename, "status": d.status,
        "chunk_count": d.chunk_count, "error": d.error,
        "created_at": d.created_at.isoformat() if d.created_at else None,
    } for d in docs]


@app.get("/documents/{document_id}")
def get_document(document_id: str, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    doc = _owned_document(db, document_id, current_user.id)
    return {"document_id": doc.id, "filename": doc.filename, "status": doc.status, "chunk_count": doc.chunk_count, "error": doc.error}


@app.post("/documents/{document_id}/chat", status_code=202)
def chat(document_id: str, payload: ChatPayload, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    doc = _owned_document(db, document_id, current_user.id)
    query = payload.query.strip()
    if not query:
        raise HTTPException(status_code=400, detail="Query cannot be empty")
    if doc.status != "completed":
        raise HTTPException(status_code=409, detail=f"Document is not ready (status: {doc.status})")
    job = _enqueue_owned_job(
        process_query_task, (query, document_id, current_user.id),
        document_id, current_user.id, "chat",
        timeout=600, result_ttl=86400, failure_ttl=604800,
        retry=Retry(max=1),
    )
    return {"job_id": job.id, "status": "queued"}


@app.post("/documents/{document_id}/chat/stream")
def chat_stream(
    document_id: str,
    payload: ChatPayload,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    doc = _owned_document(db, document_id, current_user.id)
    if doc.status != "completed":
        raise HTTPException(status_code=409, detail=f"Document is not ready (status: {doc.status})")
    query = payload.query.strip()
    if not query:
        raise HTTPException(status_code=400, detail="Query cannot be empty")

    # Capture recent turns before storing the current question so follow-up references
    # can be resolved without treating old assistant output as factual evidence.
    previous = (
        db.query(ChatMessage)
        .filter(ChatMessage.document_id == document_id, ChatMessage.owner_id == current_user.id)
        .order_by(ChatMessage.created_at.desc())
        .limit(6).all()
    )
    history_context = [{"role": item.role, "content": item.content} for item in reversed(previous)]
    # Persist the user's question before streaming. Assistant content is saved after completion.
    db.add(ChatMessage(
        id=str(uuid.uuid4()), document_id=document_id, owner_id=current_user.id,
        role="user", content=query,
    ))
    db.commit()
    owner_id = current_user.id

    def event_stream() -> Iterator[str]:
        full_answer = ""
        sources = []
        stream_db = SessionLocal()
        try:
            for event in stream_answer_question(query, document_id, owner_id, history_context):
                if event["type"] == "sources":
                    sources = event.get("sources", [])
                elif event["type"] == "token":
                    full_answer += event.get("content", "")
                yield "data: " + json.dumps(event, ensure_ascii=False) + "\n\n"
            stream_db.add(ChatMessage(
                id=str(uuid.uuid4()), document_id=document_id, owner_id=owner_id,
                role="assistant", content=full_answer,
                sources_json=json.dumps(sources, ensure_ascii=False),
            ))
            stream_db.commit()
        except Exception as exc:
            stream_db.rollback()
            yield "data: " + json.dumps({"type": "error", "message": str(exc)[:500]}) + "\n\n"
        finally:
            stream_db.close()

    return StreamingResponse(
        event_stream(), media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "Connection": "keep-alive", "X-Accel-Buffering": "no"},
    )


@app.get("/jobs/{job_id}")
def get_job(job_id: str, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    try:
        job = Job.fetch(job_id, connection=redis_conn)
    except NoSuchJobError:
        raise HTTPException(status_code=404, detail="Job not found")
    meta = job.meta or {}
    if meta.get("owner_id") != current_user.id:
        raise HTTPException(status_code=404, detail="Job not found")
    document_id = meta.get("document_id")
    doc = db.get(Document, document_id) if document_id else None
    if doc is None or doc.owner_id != current_user.id:
        raise HTTPException(status_code=404, detail="Job not found")
    status = job.get_status(refresh=True)
    status_text = status.value if hasattr(status, "value") else str(status)
    response = {
        "job_id": job_id, "status": status_text,
        "stage": meta.get("stage", status_text),
        "progress": meta.get("progress", 0),
        "document_id": document_id,
    }
    if status_text == "finished":
        response["result"] = job.return_value()
    elif status_text == "failed":
        response["error"] = meta.get("error") or "The background task failed. Check server logs."
    return response


@app.get("/documents/{document_id}/history")
def history(
    document_id: str,
    limit: int = Query(30, ge=1, le=settings.max_history_page_size),
    offset: int = Query(0, ge=0),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _owned_document(db, document_id, current_user.id)
    messages = (
        db.query(ChatMessage)
        .filter(ChatMessage.document_id == document_id, ChatMessage.owner_id == current_user.id)
        .order_by(ChatMessage.created_at.desc())
        .offset(offset).limit(limit).all()
    )
    messages.reverse()
    return [{
        "id": m.id, "role": m.role, "content": m.content,
        "sources": json.loads(m.sources_json) if m.sources_json else [],
        "created_at": m.created_at.isoformat() if m.created_at else None,
    } for m in messages]


@app.delete("/documents/{document_id}")
def delete_document(document_id: str, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    doc = _owned_document(db, document_id, current_user.id)
    if doc.status in ("queued", "processing"):
        raise HTTPException(status_code=409, detail="Wait until PDF indexing finishes before deleting this document")
    # Delete vectors and stored file before deleting the metadata row, so failures are visible and retryable.
    try:
        delete_document_vectors(document_id, current_user.id)
        delete_stored_pdf(doc.stored_path)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Document cleanup failed: {str(exc)[:300]}")
    db.delete(doc)
    db.commit()
    return {"status": "deleted", "document_id": document_id}
