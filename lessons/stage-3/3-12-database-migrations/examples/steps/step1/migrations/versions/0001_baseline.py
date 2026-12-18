"""建立 2.9 的会话和消息表。"""

from alembic import op
from sqlalchemy import text

revision = "0001"
down_revision = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE sessions (
            id text COLLATE "C" PRIMARY KEY,
            owner_id text NOT NULL,
            title text NOT NULL CONSTRAINT sessions_title_check
                CHECK (length(btrim(title)) BETWEEN 1 AND 60),
            created_at timestamptz NOT NULL,
            updated_at timestamptz NOT NULL
        )
        """)
    op.execute("""
        CREATE TABLE messages (
            id text COLLATE "C" PRIMARY KEY,
            session_id text COLLATE "C" NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
            role text NOT NULL CONSTRAINT messages_role_check CHECK (role IN ('user', 'assistant')),
            content text NOT NULL,
            created_at timestamptz NOT NULL
        )
        """)
    op.create_index(
        "sessions_owner_updated_idx",
        "sessions",
        ["owner_id", text("updated_at DESC"), text("id DESC")],
    )
    op.create_index("messages_session_created_idx", "messages", ["session_id", "created_at", "id"])


def downgrade() -> None:
    op.drop_table("messages")
    op.drop_table("sessions")
