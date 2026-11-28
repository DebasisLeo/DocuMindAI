from redis import Redis
from rq import Queue
from app.config import settings

redis_conn = Redis.from_url(settings.redis_url, decode_responses=False)
queue = Queue(name="rag_queue", connection=redis_conn, default_timeout=900)
