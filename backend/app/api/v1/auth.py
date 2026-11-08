"""Account endpoints: sign up, sign in, sign out, current user, delete account."""

from __future__ import annotations

from typing import Annotated, Any

from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.db.models import User
from app.db.session import get_db
from app.services import auth
from app.services.workspace import current_user

router = APIRouter(prefix="/api/v1/auth", tags=["auth"])
DB = Annotated[Session, Depends(get_db)]


class SignUpIn(BaseModel):
    email: str = Field(max_length=255)
    password: str = Field(max_length=256)
    display_name: str | None = Field(default=None, max_length=120)


class SignInIn(BaseModel):
    email: str = Field(max_length=255)
    password: str = Field(max_length=256)


class DeleteAccountIn(BaseModel):
    password: str = Field(max_length=256)


def _me(user: User) -> dict[str, Any]:
    return {"id": user.id, "email": user.email, "display_name": user.display_name}


@router.post("/signup", status_code=201)
def signup(body: SignUpIn, request: Request, response: Response, db: DB) -> dict[str, Any]:
    auth.limiter.check(f"signup:{auth.client_ip(request)}", limit=10, window_s=3600)
    user = auth.sign_up(db, body.email, body.password, body.display_name)
    auth.start_session(db, user, request, response)
    return _me(user)


@router.post("/login")
def login(body: SignInIn, request: Request, response: Response, db: DB) -> dict[str, Any]:
    ip = auth.client_ip(request)
    auth.limiter.check(f"login-ip:{ip}", limit=30, window_s=300)
    auth.limiter.check(f"login-email:{body.email.strip().lower()}", limit=8, window_s=300)
    user = auth.authenticate(db, body.email, body.password)
    auth.start_session(db, user, request, response)
    return _me(user)


@router.post("/logout")
def logout(request: Request, response: Response, db: DB) -> dict[str, bool]:
    auth.end_session(db, request, response)
    return {"ok": True}


@router.get("/me")
def me(user: Annotated[User, Depends(current_user)]) -> dict[str, Any]:
    return _me(user)


@router.post("/delete-account")
def delete_account(body: DeleteAccountIn, request: Request, response: Response, db: DB,
                   user: Annotated[User, Depends(current_user)]) -> dict[str, bool]:
    auth.limiter.check(f"delete:{user.id}", limit=5, window_s=300)
    auth.delete_account(db, user, body.password)
    s = get_settings()
    response.delete_cookie(s.session_cookie, path="/", secure=s.secure_cookies, httponly=True, samesite="lax")
    return {"ok": True}
