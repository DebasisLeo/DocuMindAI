import random
import httpx
from fastapi import HTTPException
from app.config import settings


def generate_otp() -> str:
    return str(random.randint(100000, 999999))


def send_otp_email(to_email: str, otp: str, purpose: str = "Email Verification") -> None:
    if not settings.brevo_api_key:
        raise HTTPException(
            status_code=503,
            detail="Email service is not configured on the server (missing BREVO_API_KEY).",
        )

    html_body = f"""
    <div style="font-family: Arial, sans-serif; max-width: 480px; margin: auto; padding: 20px; border: 1px solid #e5e7eb; border-radius: 8px;">
        <h2 style="color: #111827;">DocuMindAI — {purpose}</h2>
        <p style="color: #374151;">Use the verification code below to complete your request. This code is valid for <strong>10 minutes</strong>.</p>
        <div style="font-size: 28px; font-weight: bold; letter-spacing: 6px; text-align: center; padding: 14px; background: #f3f4f6; border-radius: 6px; margin: 16px 0; color: #111827;">
            {otp}
        </div>
        <p style="font-size: 12px; color: #6b7280;">If you did not request this, you can safely ignore this email.</p>
    </div>
    """

    response = httpx.post(
        "https://api.brevo.com/v3/smtp/email",
        headers={
            "api-key": settings.brevo_api_key,
            "Content-Type": "application/json",
            "Accept": "application/json",
        },
        json={
            "sender": {"name": "DocuMindAI", "email": settings.email_from},
            "to": [{"email": to_email}],
            "subject": f"DocuMindAI: Your {purpose} Code ({otp})",
            "htmlContent": html_body,
        },
        timeout=15.0,
    )

    if response.status_code >= 400:
        raise HTTPException(
            status_code=502,
            detail=f"Failed to send verification email: {response.text[:200]}",
        )