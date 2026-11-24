"""Desk uses the Office Postgres session. No SQLite."""

from app.database import SessionLocal, get_db

__all__ = ["SessionLocal", "get_db"]
