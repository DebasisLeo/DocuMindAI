from functools import lru_cache
import os
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    google_api_key: str
    qdrant_url: str = "http://localhost:6333"
    qdrant_api_key: str | None = None
    qdrant_collection: str = "pdf_chunks"
    redis_url: str = "redis://localhost:6379/0"
    gemini_embedding_model: str = "models/gemini-embedding-001"
    # Keep the model selected and tested by the project owner.
    gemini_chat_model: str = "gemini-3.5-flash-lite"
    upload_dir: str = "./uploads"
    max_upload_mb: int = 25
    database_url: str = "sqlite:///./rag_app.db"
    jwt_secret: str = "CHANGE_THIS_TO_A_LONG_RANDOM_SECRET"
    jwt_expire_minutes: int = 1440
    cors_origins: str = "http://localhost:5173"

    # Optional S3-compatible durable storage. If S3_BUCKET is empty, local storage is used.
    s3_endpoint_url: str | None = None
    s3_region: str = "auto"
    s3_bucket: str | None = None
    s3_access_key_id: str | None = None
    s3_secret_access_key: str | None = None

    max_history_page_size: int = 100
    retrieval_k: int = 5
    chunk_size: int = 1800
    chunk_overlap: int = 200
    embedding_batch_size: int = 64
    brevo_api_key: str | None = None
    email_from: str = "joydebasis@gmail.com"

    @property
    def allowed_origins(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()


settings = get_settings()
os.environ.setdefault("GOOGLE_API_KEY", settings.google_api_key)
