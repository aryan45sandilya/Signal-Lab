"""Email + password accounts with server-side sessions.

* Passwords: scrypt (stdlib), per-user random salt, constant-time comparison.
* Sessions: a random 256-bit token in an HttpOnly cookie; only its SHA-256 is stored,
  so a database leak does not expose usable session tokens.
* Brute force: sliding-window rate limits per client IP and per email.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import re
import secrets
import threading
import time
from collections import defaultdict, deque
from datetime import UTC, datetime, timedelta
from pathlib import Path

from fastapi import Request, Response
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.errors import AppError, ConflictError, ValidationFailed
from app.db.models import DEFAULT_THRESHOLDS, AuthSession, Dataset, ModelVersion, User, Workspace

EMAIL_RE = re.compile(r"^[^@\s]{1,64}@[^@\s]+\.[^@\s]{2,}$")
MIN_PASSWORD = 10
SCRYPT = {"n": 2**14, "r": 8, "p": 1}


class NotAuthenticated(AppError):
    status_code = 401
    code = "not_authenticated"


class TooManyAttempts(AppError):
    status_code = 429
    code = "too_many_attempts"


# --------------------------------------------------------------------------- passwords
def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(password.encode(), salt=salt, dklen=32, **SCRYPT)
    b64 = lambda b: base64.b64encode(b).decode()  # noqa: E731
    return f"scrypt${SCRYPT['n']}${SCRYPT['r']}${SCRYPT['p']}${b64(salt)}${b64(digest)}"


def verify_password(password: str, stored: str | None) -> bool:
    if not stored:
        # Spend comparable time so missing accounts are not distinguishable by timing.
        hashlib.scrypt(password.encode(), salt=b"0" * 16, dklen=32, **SCRYPT)
        return False
    try:
        _, n, r, p, salt, digest = stored.split("$")
        calc = hashlib.scrypt(password.encode(), salt=base64.b64decode(salt), dklen=32, n=int(n), r=int(r), p=int(p))
        return hmac.compare_digest(calc, base64.b64decode(digest))
    except (ValueError, TypeError):
        return False


def validate_credentials(email: str, password: str) -> str:
    email = email.strip().lower()
    if not EMAIL_RE.match(email):
        raise ValidationFailed("Enter a valid email address.", code="invalid_email")
    if len(password) < MIN_PASSWORD:
        raise ValidationFailed(f"Password must be at least {MIN_PASSWORD} characters.", code="weak_password")
    if len(password) > 256:
        raise ValidationFailed("Password is too long.", code="weak_password")
    if password.lower() in {email, email.split("@")[0]}:
        raise ValidationFailed("Password must not be your email address.", code="weak_password")
    return email


# --------------------------------------------------------------------------- rate limiting
class RateLimiter:
    """In-memory sliding window. Sufficient for a single API instance."""

    def __init__(self) -> None:
        self._hits: dict[str, deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()

    def check(self, key: str, limit: int, window_s: int) -> None:
        now = time.monotonic()
        with self._lock:
            q = self._hits[key]
            while q and now - q[0] > window_s:
                q.popleft()
            if len(q) >= limit:
                retry = int(window_s - (now - q[0])) + 1
                raise TooManyAttempts(f"Too many attempts. Try again in {retry} seconds.", details={"retry_after_s": retry})
            q.append(now)

    def reset(self) -> None:
        with self._lock:
            self._hits.clear()


limiter = RateLimiter()


def client_ip(request: Request) -> str:
    # The backend is only reachable through the web proxy, which forwards the original client IP.
    fwd = request.headers.get("x-forwarded-for", "")
    return fwd.split(",")[0].strip() or (request.client.host if request.client else "unknown")


# --------------------------------------------------------------------------- sessions
def _token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def start_session(db: Session, user: User, request: Request, response: Response) -> None:
    s = get_settings()
    token = secrets.token_urlsafe(32)
    expires = datetime.now(UTC) + timedelta(days=s.session_days)
    db.add(AuthSession(user_id=user.id, token_hash=_token_hash(token), expires_at=expires,
                       user_agent=(request.headers.get("user-agent") or "")[:255]))
    user.last_login_at = datetime.now(UTC)
    db.commit()
    response.set_cookie(
        s.session_cookie, token, max_age=s.session_days * 86400, httponly=True,
        secure=s.secure_cookies, samesite="lax", path="/",
    )


def end_session(db: Session, request: Request, response: Response) -> None:
    s = get_settings()
    token = request.cookies.get(s.session_cookie)
    if token:
        db.execute(delete(AuthSession).where(AuthSession.token_hash == _token_hash(token)))
        db.commit()
    response.delete_cookie(s.session_cookie, path="/", secure=s.secure_cookies, httponly=True, samesite="lax")


def user_from_request(db: Session, request: Request) -> User:
    token = request.cookies.get(get_settings().session_cookie)
    if not token:
        raise NotAuthenticated("Sign in to continue.")
    sess = db.scalar(select(AuthSession).where(AuthSession.token_hash == _token_hash(token)))
    if not sess:
        raise NotAuthenticated("Your session has ended. Sign in again.")
    expires = sess.expires_at if sess.expires_at.tzinfo else sess.expires_at.replace(tzinfo=UTC)
    if expires < datetime.now(UTC):
        db.delete(sess)
        db.commit()
        raise NotAuthenticated("Your session has expired. Sign in again.")
    user = db.get(User, sess.user_id)
    if not user:
        raise NotAuthenticated("Sign in to continue.")
    return user


# --------------------------------------------------------------------------- accounts
def sign_up(db: Session, email: str, password: str, display_name: str | None) -> User:
    if not get_settings().allow_signups:
        raise AppError("New sign-ups are currently closed.", code="signups_closed")
    email = validate_credentials(email, password)
    if db.scalar(select(User.id).where(User.email == email)):
        raise ConflictError("An account with this email already exists. Sign in instead.", code="email_taken")
    name = (display_name or "").strip()[:120] or email.split("@")[0]
    user = User(email=email, display_name=name, password_hash=hash_password(password))
    db.add(user)
    db.flush()
    db.add(Workspace(name=f"{name}'s workspace", owner_id=user.id, risk_thresholds=dict(DEFAULT_THRESHOLDS)))
    db.commit()
    return user


def authenticate(db: Session, email: str, password: str) -> User:
    user = db.scalar(select(User).where(User.email == email.strip().lower()))
    if not verify_password(password, user.password_hash if user else None) or not user:
        raise NotAuthenticated("Email or password is incorrect.", code="invalid_credentials")
    return user


def delete_account(db: Session, user: User, password: str) -> None:
    if not verify_password(password, user.password_hash):
        raise NotAuthenticated("Password is incorrect.", code="invalid_credentials")
    files: list[str] = []
    for ws in db.scalars(select(Workspace).where(Workspace.owner_id == user.id)):
        for ds in db.scalars(select(Dataset).where(Dataset.workspace_id == ws.id)):
            files += [v.storage_path for v in ds.versions]
        files += [p for p in db.scalars(select(ModelVersion.artifact_path).where(ModelVersion.workspace_id == ws.id)) if p]
        db.delete(ws)
    db.flush()  # remove workspaces (and their cascaded rows) before the user row
    db.delete(user)
    db.commit()
    for f in files:
        Path(f).unlink(missing_ok=True)
