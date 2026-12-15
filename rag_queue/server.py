import base64
import json
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Iterator

from fastapi import FastAPI, Depends, HTTPException, UploadFile, File, Query, BackgroundTasks
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse, FileResponse
from starlette.background import BackgroundTask
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy.orm import Session
from rq import Retry
from rq.job import Job
from rq.exceptions import NoSuchJobError
from pypdf import PdfReader
from io import BytesIO
from langchain_core.messages import HumanMessage

from app.config import settings
from app.database import Base, engine, get_db, SessionLocal
from app.models import User, Document, ChatMessage
from app.security import hash_password, verify_password, create_access_token
from app.dependencies import get_current_user
from client.rq_client import queue, redis_conn
from queues.tasks import index_document_task, process_query_task
from services.rag_service import (
    delete_document_vectors,
    stream_answer_question,
    generate_podcast_script,
    detect_smart_tools,
    run_smart_tool,
    get_qdrant_client,
    _invoke_chat_with_fallback,
)
from services.storage_service import store_pdf, delete_stored_pdf, download_to_temp
from services.email_service import generate_otp, send_otp_email

Base.metadata.create_all(bind=engine)
Path(settings.upload_dir).mkdir(parents=True, exist_ok=True)

app = FastAPI(
    title="PDF RAG API",
    description="Multi-user asynchronous PDF RAG application",
    version="3.4.0",
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.allowed_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)


class AuthPayload(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)


class RegisterPayload(AuthPayload):
    full_name: str | None = Field(default=None, max_length=120)


class VerifyOtpPayload(BaseModel):
    email: EmailStr
    otp: str = Field(min_length=6, max_length=6)


class EmailOnlyPayload(BaseModel):
    email: EmailStr


class ResetPasswordPayload(BaseModel):
    email: EmailStr
    otp: str = Field(min_length=6, max_length=6)
    new_password: str = Field(min_length=8, max_length=128)


class ProfileUpdatePayload(BaseModel):
    full_name: str | None = Field(default=None, max_length=120)
    avatar_url: str | None = Field(default=None, max_length=1_500_000)


class ChatPayload(BaseModel):
    query: str = Field(min_length=1, max_length=8000)


class MultiChatPayload(BaseModel):
    query: str = Field(min_length=1, max_length=8000)
    document_ids: list[str] = Field(min_length=1, max_length=50)


class PodcastPayload(BaseModel):
    document_ids: list[str] = Field(min_length=1, max_length=50)


class SmartToolRunPayload(BaseModel):
    document_ids: list[str] = Field(min_length=1, max_length=50)
    tool_id: str = Field(min_length=1, max_length=40)


def _user_summary(user: User) -> dict:
    return {
        "id": user.id,
        "email": user.email,
        "full_name": user.full_name or user.email.split("@")[0],
        "avatar_url": user.avatar_url,
        "is_verified": user.is_verified,
    }


def _enqueue_owned_job(func, args: tuple, document_id: str, owner_id: str, job_type: str, **options):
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

    try:
        get_qdrant_client().get_collections()
        qdrant_health = "ok"
    except Exception:
        qdrant_health = "unavailable"

    return {"status": "ok", "queue": queue_health, "qdrant": qdrant_health}


@app.post("/auth/register")
def register(payload: RegisterPayload, background_tasks: BackgroundTasks, db: Session = Depends(get_db)):
    email = payload.email.lower()
    existing = db.query(User).filter(User.email == email).first()
    if existing and existing.is_verified:
        raise HTTPException(status_code=409, detail="An account with this email already exists")

    otp = generate_otp()
    expires = datetime.now(timezone.utc) + timedelta(minutes=10)
    clean_name = (payload.full_name or "").strip() or email.split("@")[0]

    if existing and not existing.is_verified:
        existing.password_hash = hash_password(payload.password)
        existing.full_name = clean_name
        existing.otp_code = otp
        existing.otp_expires_at = expires
        user = existing
    else:
        user = User(
            id=str(uuid.uuid4()),
            email=email,
            password_hash=hash_password(payload.password),
            full_name=clean_name,
            is_verified=False,
            otp_code=otp,
            otp_expires_at=expires,
        )
        db.add(user)

    db.commit()
    background_tasks.add_task(send_otp_email, email, otp, "Email Verification")
    return {
        "requires_verification": True,
        "email": email,
        "message": "Verification code sent to your email.",
    }


@app.post("/auth/verify-email")
def verify_email(payload: VerifyOtpPayload, db: Session = Depends(get_db)):
    email = payload.email.lower()
    user = db.query(User).filter(User.email == email).first()
    if user is None:
        raise HTTPException(status_code=404, detail="Account not found")
    if user.is_verified:
        return {"access_token": create_access_token(user.id), "token_type": "bearer", "user": _user_summary(user)}

    now = datetime.now(timezone.utc)
    if not user.otp_code or user.otp_code != payload.otp.strip():
        raise HTTPException(status_code=400, detail="Invalid verification code")
    if not user.otp_expires_at or user.otp_expires_at < now:
        raise HTTPException(status_code=400, detail="Verification code has expired. Please request a new one.")

    user.is_verified = True
    user.otp_code = None
    user.otp_expires_at = None
    db.commit()
    return {"access_token": create_access_token(user.id), "token_type": "bearer", "user": _user_summary(user)}


@app.post("/auth/resend-otp")
def resend_otp(payload: EmailOnlyPayload, background_tasks: BackgroundTasks, db: Session = Depends(get_db)):
    email = payload.email.lower()
    user = db.query(User).filter(User.email == email).first()
    if user is None:
        raise HTTPException(status_code=404, detail="Account not found")
    if user.is_verified:
        raise HTTPException(status_code=400, detail="Email is already verified")

    otp = generate_otp()
    user.otp_code = otp
    user.otp_expires_at = datetime.now(timezone.utc) + timedelta(minutes=10)
    db.commit()
    background_tasks.add_task(send_otp_email, email, otp, "Email Verification")
    return {"message": "A new verification code has been sent to your email."}


@app.post("/auth/login")
def login(payload: AuthPayload, db: Session = Depends(get_db)):
    user = db.query(User).filter(User.email == payload.email.lower()).first()
    if user is None or not verify_password(payload.password, user.password_hash):
        raise HTTPException(status_code=401, detail="Incorrect email or password")
    if not user.is_verified:
        raise HTTPException(status_code=403, detail="Email not verified. Please verify your email first.")
    return {"access_token": create_access_token(user.id), "token_type": "bearer", "user": _user_summary(user)}


@app.post("/auth/forgot-password")
def forgot_password(payload: EmailOnlyPayload, background_tasks: BackgroundTasks, db: Session = Depends(get_db)):
    email = payload.email.lower()
    user = db.query(User).filter(User.email == email).first()
    if user is not None:
        otp = generate_otp()
        user.otp_code = otp
        user.otp_expires_at = datetime.now(timezone.utc) + timedelta(minutes=10)
        db.commit()
        background_tasks.add_task(send_otp_email, email, otp, "Password Reset")
    return {"message": "If an account exists with this email, a password reset code has been sent."}


@app.post("/auth/reset-password")
def reset_password(payload: ResetPasswordPayload, db: Session = Depends(get_db)):
    email = payload.email.lower()
    user = db.query(User).filter(User.email == email).first()
    now = datetime.now(timezone.utc)
    if (
        user is None
        or not user.otp_code
        or user.otp_code != payload.otp.strip()
        or not user.otp_expires_at
        or user.otp_expires_at < now
    ):
        raise HTTPException(status_code=400, detail="Invalid or expired reset code")

    user.password_hash = hash_password(payload.new_password)
    user.is_verified = True
    user.otp_code = None
    user.otp_expires_at = None
    db.commit()
    return {"message": "Password reset successful. You can now log in with your new password."}


@app.get("/auth/me")
def me(current_user: User = Depends(get_current_user)):
    return _user_summary(current_user)


@app.put("/auth/profile")
def update_profile(
    payload: ProfileUpdatePayload,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if payload.full_name is not None:
        cleaned = payload.full_name.strip()
        current_user.full_name = cleaned if cleaned else current_user.email.split("@")[0]
    if payload.avatar_url is not None:
        current_user.avatar_url = payload.avatar_url.strip() or None
    db.commit()
    db.refresh(current_user)
    return _user_summary(current_user)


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


@app.get("/documents/{document_id}/file")
def get_document_file(
    document_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    doc = _owned_document(db, document_id, current_user.id)
    try:
        local_path = download_to_temp(doc.stored_path)
    except Exception:
        raise HTTPException(status_code=404, detail="Stored PDF file is no longer available on disk. Please re-upload.")

    is_temp = local_path != doc.stored_path
    cleanup = BackgroundTask(lambda: Path(local_path).unlink(missing_ok=True)) if is_temp else None
    return FileResponse(
        path=local_path,
        media_type="application/pdf",
        headers={"Content-Disposition": f'inline; filename="{doc.filename}"'},
        background=cleanup,
    )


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

    previous = (
        db.query(ChatMessage)
        .filter(ChatMessage.document_id == document_id, ChatMessage.owner_id == current_user.id)
        .order_by(ChatMessage.created_at.desc())
        .limit(6).all()
    )
    history_context = [{"role": item.role, "content": item.content} for item in reversed(previous)]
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
            if full_answer.strip():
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


@app.post("/documents/chat-multi/stream")
def chat_multi_stream(
    payload: MultiChatPayload,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    unique_ids = list(dict.fromkeys(payload.document_ids))
    docs = (
        db.query(Document)
        .filter(Document.id.in_(unique_ids), Document.owner_id == current_user.id)
        .all()
    )
    if not docs:
        raise HTTPException(status_code=404, detail="No matching documents found")

    not_ready = [d.filename for d in docs if d.status != "completed"]
    if not_ready:
        raise HTTPException(
            status_code=409,
            detail=f"Some PDFs are still processing: {', '.join(not_ready[:3])}",
        )

    query = payload.query.strip()
    if not query:
        raise HTTPException(status_code=400, detail="Query cannot be empty")

    primary_doc_id = unique_ids[0]
    previous = (
        db.query(ChatMessage)
        .filter(ChatMessage.document_id == primary_doc_id, ChatMessage.owner_id == current_user.id)
        .order_by(ChatMessage.created_at.desc())
        .limit(6)
        .all()
    )
    history_context = [{"role": item.role, "content": item.content} for item in reversed(previous)]

    db.add(ChatMessage(
        id=str(uuid.uuid4()),
        document_id=primary_doc_id,
        owner_id=current_user.id,
        role="user",
        content=query,
    ))
    db.commit()
    owner_id = current_user.id

    def event_stream() -> Iterator[str]:
        full_answer = ""
        sources = []
        stream_db = SessionLocal()
        try:
            for event in stream_answer_question(query, unique_ids, owner_id, history_context):
                if event["type"] == "sources":
                    sources = event.get("sources", [])
                elif event["type"] == "token":
                    full_answer += event.get("content", "")
                yield "data: " + json.dumps(event, ensure_ascii=False) + "\n\n"
            if full_answer.strip():
                stream_db.add(ChatMessage(
                    id=str(uuid.uuid4()),
                    document_id=primary_doc_id,
                    owner_id=owner_id,
                    role="assistant",
                    content=full_answer,
                    sources_json=json.dumps(sources, ensure_ascii=False),
                ))
                stream_db.commit()
        except Exception as exc:
            stream_db.rollback()
            yield "data: " + json.dumps({"type": "error", "message": str(exc)[:500]}) + "\n\n"
        finally:
            stream_db.close()

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "Connection": "keep-alive", "X-Accel-Buffering": "no"},
    )


@app.post("/documents/smart-tools/detect")
def detect_document_tools(
    payload: PodcastPayload,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    unique_ids = list(dict.fromkeys(payload.document_ids))
    docs = (
        db.query(Document)
        .filter(Document.id.in_(unique_ids), Document.owner_id == current_user.id, Document.status == "completed")
        .all()
    )
    if not docs:
        return {"doc_type": "Document Workspace", "recommended_tools": []}
    return detect_smart_tools([d.id for d in docs], current_user.id)


@app.post("/documents/smart-tools/run")
def execute_document_tool(
    payload: SmartToolRunPayload,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    unique_ids = list(dict.fromkeys(payload.document_ids))
    docs = (
        db.query(Document)
        .filter(Document.id.in_(unique_ids), Document.owner_id == current_user.id, Document.status == "completed")
        .all()
    )
    if not docs:
        raise HTTPException(status_code=400, detail="No completed PDFs available for this tool.")
    try:
        return run_smart_tool(payload.tool_id, [d.id for d in docs], current_user.id)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Smart tool execution failed: {str(exc)[:300]}")


@app.post("/documents/podcast")
def create_podcast_overview(
    payload: PodcastPayload,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    unique_ids = list(dict.fromkeys(payload.document_ids))
    docs = (
        db.query(Document)
        .filter(Document.id.in_(unique_ids), Document.owner_id == current_user.id, Document.status == "completed")
        .all()
    )
    if not docs:
        raise HTTPException(status_code=400, detail="No completed PDFs available for audio overview.")
    try:
        dialogue = generate_podcast_script([d.id for d in docs], current_user.id)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Could not generate audio overview: {str(exc)[:300]}")
    return {"dialogue": dialogue}


@app.post("/audio/transcribe")
async def transcribe_audio(
    file: UploadFile = File(...),
    current_user: User = Depends(get_current_user),
):
    audio_bytes = await file.read(10 * 1024 * 1024)
    await file.close()
    if not audio_bytes:
        raise HTTPException(status_code=400, detail="Empty audio recording")

    mime_type = file.content_type or "audio/webm"
    b64_audio = base64.b64encode(audio_bytes).decode("utf-8")

    message = HumanMessage(
        content=[
            {
                "type": "text",
                "text": "Transcribe the spoken question in this audio accurately into plain text (Bangla or English). Return ONLY the transcribed text without quotes or commentary.",
            },
            {
                "type": "media",
                "data": b64_audio,
                "mime_type": mime_type,
            },
        ]
    )
    response = _invoke_chat_with_fallback([message], temperature=0.0, json_mode=False)
    text = response.content if isinstance(response.content, str) else str(response.content)
    return {"text": text.strip()}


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
    try:
        delete_document_vectors(document_id, current_user.id)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Vector cleanup failed: {str(exc)[:300]}")
    try:
        delete_stored_pdf(doc.stored_path)
    except Exception:
        pass
    db.delete(doc)
    db.commit()
    return {"status": "deleted", "document_id": document_id}