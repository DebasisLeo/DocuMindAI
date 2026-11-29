#!/usr/bin/env bash
mkdir -p uploads
python -m rq.cli worker rag_queue --url "$REDIS_URL" &
exec uvicorn server:app --host 0.0.0.0 --port ${PORT:-8000}
