from typing import Optional

from ..extensions import db
from ..models import ActivityLog, Notification, User


def log(action: str, detail: Optional[str] = None, user_id: Optional[int] = None, commit: bool = True) -> None:
    db.session.add(ActivityLog(action=action, detail=detail, user_id=user_id))
    if commit:
        db.session.commit()


def notify(user_id: int, title: str, body: Optional[str] = None, link: Optional[str] = None,
           kind: str = "info", commit: bool = True) -> None:
    db.session.add(Notification(user_id=user_id, title=title, body=body, link=link, kind=kind))
    if commit:
        db.session.commit()


def notify_admins(title: str, body: Optional[str] = None, link: Optional[str] = None, kind: str = "info") -> None:
    for admin in User.query.filter_by(role="admin", is_active_flag=True):
        notify(admin.id, title, body, link, kind, commit=False)
    db.session.commit()
