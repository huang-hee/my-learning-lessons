"""给大表建索引：不挡住写入，要离开事务执行，失败后可以重跑。"""

from alembic import op

revision = "0003"
down_revision = "0002"
INDEX = "sessions_title_idx"


def upgrade() -> None:
    with op.get_context().autocommit_block():
        # 上一次中途失败会留下同名的无效索引，先删掉
        op.drop_index(INDEX, "sessions", if_exists=True, postgresql_concurrently=True)
        op.create_index(INDEX, "sessions", ["title"], postgresql_concurrently=True)


def downgrade() -> None:
    op.drop_index(INDEX, "sessions")
