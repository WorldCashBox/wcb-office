from sqlalchemy.orm import DeclarativeBase


class Base(DeclarativeBase):
    """Desk tables only. Office models stay on app.models.Base."""
