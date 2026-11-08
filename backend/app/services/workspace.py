"""Workspace bootstrap and request scoping.

SignalLab currently runs in single-user local mode: one user and one workspace are
created on first start. Every query is scoped by ``workspace_id`` so the data layer
is ready for real multi-tenant authentication (see README "Known limitations").
"""

from fastapi import Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.models import DEFAULT_THRESHOLDS, Notification, User, Workspace
from app.db.session import SessionLocal, get_db

LOCAL_EMAIL = "local@signallab.dev"


def bootstrap() -> None:
    with SessionLocal() as db:
        user = db.scalar(select(User).where(User.email == LOCAL_EMAIL))
        if not user:
            user = User(email=LOCAL_EMAIL, display_name="Local analyst")
            db.add(user)
            db.flush()
        ws = db.scalar(select(Workspace).where(Workspace.owner_id == user.id))
        if not ws:
            db.add(Workspace(name="Retention analytics", owner_id=user.id, risk_thresholds=dict(DEFAULT_THRESHOLDS)))
        db.commit()


def current_user(db: Session = Depends(get_db)) -> User:
    user = db.scalar(select(User).where(User.email == LOCAL_EMAIL))
    assert user is not None, "bootstrap() must run at startup"
    return user


def current_workspace(db: Session = Depends(get_db), user: User = Depends(current_user)) -> Workspace:
    ws = db.scalar(select(Workspace).where(Workspace.owner_id == user.id).order_by(Workspace.id))
    assert ws is not None
    return ws


def notify(db: Session, workspace_id: int, kind: str, title: str, body: str | None = None, link: str | None = None) -> None:
    db.add(Notification(workspace_id=workspace_id, kind=kind, title=title, body=body, link=link))
