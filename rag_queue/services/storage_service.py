import os
import tempfile
from pathlib import Path
from urllib.parse import urlparse
import boto3
from botocore.config import Config
from app.config import settings


def _s3_client():
    if not settings.s3_bucket:
        return None
    return boto3.client(
        "s3",
        endpoint_url=settings.s3_endpoint_url,
        region_name=settings.s3_region,
        aws_access_key_id=settings.s3_access_key_id,
        aws_secret_access_key=settings.s3_secret_access_key,
        config=Config(signature_version="s3v4"),
    )


def store_pdf(owner_id: str, document_id: str, filename: str, content: bytes) -> str:
    client = _s3_client()
    if client:
        key = f"users/{owner_id}/documents/{document_id}.pdf"
        client.put_object(Bucket=settings.s3_bucket, Key=key, Body=content, ContentType="application/pdf")
        return f"s3://{settings.s3_bucket}/{key}"
    user_dir = Path(settings.upload_dir) / owner_id
    user_dir.mkdir(parents=True, exist_ok=True)
    path = user_dir / f"{document_id}.pdf"
    path.write_bytes(content)
    return str(path.resolve())


def download_to_temp(stored_path: str) -> str:
    if stored_path.startswith("s3://"):
        parsed = urlparse(stored_path)
        bucket, key = parsed.netloc, parsed.path.lstrip("/")
        fd, temp_path = tempfile.mkstemp(suffix=".pdf")
        os.close(fd)
        try:
            _s3_client().download_file(bucket, key, temp_path)
            return temp_path
        except Exception:
            Path(temp_path).unlink(missing_ok=True)
            raise
    if not Path(stored_path).is_file():
        raise FileNotFoundError("Stored PDF file is unavailable to the worker")
    return stored_path


def delete_stored_pdf(stored_path: str) -> None:
    if stored_path.startswith("s3://"):
        parsed = urlparse(stored_path)
        _s3_client().delete_object(Bucket=parsed.netloc, Key=parsed.path.lstrip("/"))
    else:
        Path(stored_path).unlink(missing_ok=True)
