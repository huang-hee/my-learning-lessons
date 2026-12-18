# region imports
from datetime import datetime
from typing import Literal

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, Index, Text, false, text
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship


class Base(DeclarativeBase):
    pass


# endregion imports


# region sessions
class SessionRow(Base):
    __tablename__ = "sessions"
    __table_args__ = (
        CheckConstraint("length(btrim(title)) BETWEEN 1 AND 60", name="sessions_title_check"),
        Index("sessions_owner_updated_idx", "owner_id", text("updated_at DESC"), text("id DESC")),
    )

    id: Mapped[str] = mapped_column(Text(collation="C"), primary_key=True)
    owner_id: Mapped[str] = mapped_column(Text)
    title: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    archived: Mapped[bool] = mapped_column(server_default=false())
    messages: Mapped[list["MessageRow"]] = relationship(lazy="raise")


# endregion sessions


# region messages
class MessageRow(Base):
    __tablename__ = "messages"
    __table_args__ = (
        CheckConstraint("role IN ('user', 'assistant')", name="messages_role_check"),
        Index("messages_session_created_idx", "session_id", "created_at", "id"),
    )

    id: Mapped[str] = mapped_column(Text(collation="C"), primary_key=True)
    session_id: Mapped[str] = mapped_column(
        Text(collation="C"), ForeignKey("sessions.id", ondelete="CASCADE")
    )
    role: Mapped[Literal["user", "assistant"]] = mapped_column(Text)
    content: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


# endregion messages
