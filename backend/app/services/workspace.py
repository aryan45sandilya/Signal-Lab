"""Request scoping: every API call runs as the signed-in user, inside that user's workspace.

All data queries filter by ``workspace_id``, so one account can never read or change another's
datasets, models, predictions or explanations (see tests/test_auth.py).
"""

from fastapi import Depends, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.models import DEFAULT_THRESHOLDS, Notification, User, Workspace
from app.db.session import get_db
from app.services.auth import user_from_request


def current_user(request: Request, db: Session = Depends(get_db)) -> User:
    return user_from_request(db, request)


def current_workspace(db: Session = Depends(get_db), user: User = Depends(current_user)) -> Workspace:
    ws = db.scalar(select(Workspace).where(Workspace.owner_id == user.id).order_by(Workspace.id))
    if ws is None:  # defensive: every sign-up creates one
        ws = Workspace(name=f"{user.display_name}'s workspace", owner_id=user.id, risk_thresholds=dict(DEFAULT_THRESHOLDS))
        db.add(ws)
        db.commit()
    return ws


def notify(db: Session, workspace_id: int, kind: str, title: str, body: str | None = None, link: str | None = None) -> None:
    db.add(Notification(workspace_id=workspace_id, kind=kind, title=title, body=body, link=link))
