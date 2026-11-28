# DocuMind — Multi-user PDF RAG

This is the integrated implementation built on the supplied Phase 1 backend. It retains the selected chat model `gemini-3.5-flash-lite` and the Gemini embedding model `models/gemini-embedding-001`.

## Included phases

- **Phase 1 — Backend foundation:** account registration/login, JWT-protected routes, document ownership, shared Qdrant collection with `document_id` + `owner_id` payload filters, PDF upload and document-scoped chat.
- **Phase 2 — Background processing:** RQ indexing worker, Valkey/Redis queue, job metadata, indexing progress, bounded retry, file validation, S3-compatible object storage support.
- **Phase 3 — RAG/chat features:** persisted chat history with pagination and follow-up context, page/source metadata, asynchronous chat jobs, and Server-Sent Events (SSE) token streaming.
- **Phase 4 — Frontend:** React + Vite chat application, authentication, PDF upload, document list/status, streaming chat, source page chips, and document deletion.
- **Phase 5 — Deployment:** backend Dockerfile, Render API/worker blueprint, Vercel SPA configuration, PostgreSQL support, external Redis/Qdrant, and S3-compatible durable file storage.

> This package has been syntax-checked. Cloud integrations and Gemini calls still require your own credentials and must be tested in your environment before describing the app as production-verified.

## 1. Local requirements

- Python 3.11 or 3.12 recommended for deployment parity (your local Python 3.13 may also work with the pinned ranges; install and test dependencies in a fresh virtual environment).
- Node.js 20+ and npm.
- Docker Desktop.
- Google AI API key with access to your chosen chat and embedding models.

## 2. Start Qdrant and Valkey

From the `GenAI_complete` directory:

```bash
docker compose -f docker-compose.local.yml up -d
docker ps
```

Qdrant: `http://localhost:6333/dashboard`

Valkey: `localhost:6379`

You can continue using your two separate compose files instead; this combined file is only a local convenience.

## 3. Configure and run the backend API

```bash
cd rag_queue
python3 -m venv .venv
source .venv/bin/activate
pip install --upgrade pip
pip install -r requirements.txt
cp .env.example .env
```

Edit `rag_queue/.env`:

```env
GOOGLE_API_KEY=YOUR_NEW_GOOGLE_API_KEY
QDRANT_URL=http://localhost:6333
REDIS_URL=redis://localhost:6379/0
GEMINI_EMBEDDING_MODEL=models/gemini-embedding-001
GEMINI_CHAT_MODEL=gemini-3.5-flash-lite
EMBEDDING_BATCH_SIZE=16
DATABASE_URL=sqlite:///./rag_app.db
JWT_SECRET=PASTE_A_RANDOM_SECRET
CORS_ORIGINS=http://localhost:5173
```

Generate a JWT secret with:

```bash
openssl rand -hex 32
```

Run the API from the `rag_queue` directory:

```bash
uvicorn server:app --reload --host 0.0.0.0 --port 8000
```

API docs: `http://localhost:8000/docs`

## 4. Run the RQ worker

Open another terminal, enter the same `rag_queue` directory, activate the same virtual environment, then run:

```bash
OBJC_DISABLE_INITIALIZE_FORK_SAFETY=YES rq worker rag_queue
```

The Objective-C environment variable is a macOS workaround for Python fork-related crashes. Do not add it to the Linux production worker command.

## 5. Run the React frontend

Open another terminal:

```bash
cd frontend
npm install
cp .env.example .env
npm run dev
```

Open `http://localhost:5173`.

The frontend uses `VITE_API_BASE_URL` (default `http://localhost:8000`).

## 6. User flow

1. Register an account or sign in.
2. Upload a PDF (maximum default size: 25 MB).
3. The API stores the file and enqueues an indexing task.
4. The RQ worker downloads/reads the PDF, splits it, embeds chunks, and writes them to Qdrant with both `document_id` and `owner_id` payloads.
5. The UI polls job/document status. Once completed, open the document and ask a question.
6. Chat uses `/documents/{document_id}/chat/stream` (SSE) so tokens appear as they are generated. The non-streaming RQ endpoint `/documents/{document_id}/chat` remains available.
7. Conversation history is persisted and includes retrieved source page metadata.

## 7. Important API endpoints

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/auth/register` | Create account |
| POST | `/auth/login` | Sign in |
| GET | `/auth/me` | Current account |
| POST | `/documents/upload` | Upload and queue PDF indexing |
| GET | `/documents` | List current user's PDFs |
| GET | `/documents/{id}` | Document status |
| GET | `/jobs/{job_id}` | RQ job status and progress |
| POST | `/documents/{id}/chat` | Queue a non-streaming RAG question |
| POST | `/documents/{id}/chat/stream` | Stream answer using SSE |
| GET | `/documents/{id}/history?limit=30&offset=0` | Paginated chat history |
| DELETE | `/documents/{id}` | Delete file, vectors, and metadata |

All document and job routes require `Authorization: Bearer <access_token>`.

## 8. Phase 5 deployment checklist

Do not deploy with `localhost` service URLs or local filesystem uploads. Deploy these components separately:

1. **Qdrant Cloud:** create a cluster and set `QDRANT_URL` + `QDRANT_API_KEY`.
2. **Managed Redis/Valkey:** create a managed instance and set `REDIS_URL` (use the provider's TLS URL if supplied, often `rediss://...`). The API and worker must use the same queue URL.
3. **Managed PostgreSQL:** set `DATABASE_URL` on both API and worker. The app converts `postgres://` / `postgresql://` URLs to the psycopg SQLAlchemy driver form.
4. **S3-compatible object storage:** create a private bucket and set `S3_ENDPOINT_URL`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, and `S3_SECRET_ACCESS_KEY` on both API and worker. Cloudflare R2 or another S3-compatible service can be used. Keep the bucket private.
5. **Backend API:** deploy `rag_queue` as a Docker web service using `rag_queue/Dockerfile`, command `uvicorn server:app --host 0.0.0.0 --port $PORT`.
6. **RQ worker:** deploy a second service from the same Dockerfile with command `rq worker rag_queue`.
7. **Shared environment:** API and worker must share identical `GOOGLE_API_KEY`, `QDRANT_URL`, `QDRANT_API_KEY`, `QDRANT_COLLECTION`, `REDIS_URL`, `DATABASE_URL`, `JWT_SECRET`, `GEMINI_CHAT_MODEL`, `GEMINI_EMBEDDING_MODEL`, and S3 settings. The worker's `JWT_SECRET` must match the API's even though it does not issue tokens.
8. **Frontend:** deploy `frontend` as a Vercel project. Set `VITE_API_BASE_URL` to the public HTTPS backend URL. Set backend `CORS_ORIGINS` to the exact deployed frontend origin (for example `https://your-project.vercel.app`, without a trailing slash).
9. **Health check:** use `GET /health`. Test registration, upload, worker indexing, chat streaming, history, and deletion from the deployed website.

The included root-level `render.yaml` is a starter blueprint for API and worker services. Create managed PostgreSQL, Redis/Key Value, Qdrant, and object storage separately, then supply the environment variables in the Render dashboard. Check the provider's current pricing and availability before selecting plans; free tiers may sleep, have storage limits, or not support persistent workers.

## 9. Operational/security notes

- Never commit `.env`, API keys, JWT secrets, storage credentials, uploaded PDFs, or database files.
- Since the original archive included environment files, rotate any API keys that were present in that archive. Use a newly generated Google API key.
- The local fallback stores files on disk and is only for local development. Production API and worker instances need shared durable object storage; otherwise the worker may not see the API's uploaded file.
- The Qdrant collection is shared, but retrieval and deletion always filter by both owner and document IDs. Never remove those filters.
- The current frontend stores the bearer token in browser localStorage for a straightforward demo. For a higher-security public product, move authentication to secure, HttpOnly, SameSite cookies and add CSRF protection.
- Add database migrations (Alembic), rate limiting, abuse controls, malware scanning, usage quotas, and monitoring before broad public launch.
- Scanned/image-only PDFs need OCR; this version reports that no readable text was found rather than silently returning empty answers.
- Gemini API usage and vector storage may incur costs. Set provider quotas/budgets and a file-size/page limit appropriate to your account.
- SSE chat runs in the API process to stream tokens. The regular `/chat` endpoint remains RQ-backed for queued processing.
