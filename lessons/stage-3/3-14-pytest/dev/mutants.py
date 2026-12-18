from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True, slots=True)
class Mutation:
    label: str
    file: str
    original: str
    replacement: str

    def apply(self, package: Path) -> None:
        path = package / self.file
        source = path.read_text(encoding="utf-8")
        if source.count(self.original) != 1:
            raise RuntimeError(f"错误实现「{self.label}」的替换点在 {self.file} 中不唯一")
        path.write_text(source.replace(self.original, self.replacement), encoding="utf-8")


TRIM = Mutation(
    "标题保留首尾空白",
    "session_service.py",
    "    title = title.strip()\n",
    "",
)
EMPTY_TITLE = Mutation(
    "允许空标题",
    "session_service.py",
    "if not 1 <= len(title) <= 60:",
    "if not 0 <= len(title) <= 60:",
)
MAX_TITLE = Mutation(
    "允许 61 字的标题",
    "session_service.py",
    "if not 1 <= len(title) <= 60:",
    "if not 1 <= len(title) <= 61:",
)
REJECT_ONE_CHAR = Mutation(
    "拒绝 1 字的标题",
    "session_service.py",
    "if not 1 <= len(title) <= 60:",
    "if not 2 <= len(title) <= 60:",
)
REJECT_SIXTY_CHARS = Mutation(
    "拒绝 60 字的标题",
    "session_service.py",
    "if not 1 <= len(title) <= 60:",
    "if not 1 <= len(title) <= 59:",
)
WRONG_TITLE_FIELD = Mutation(
    "标题错误指向了别的字段",
    "session_service.py",
    'raise invalid_request(["title"],',
    'raise invalid_request(["other"],',
)
LIST_OWNER = Mutation(
    "列表混入其他用户的会话",
    "session_repository.py",
    "[row for row in self._sessions.values() if row.owner_id == owner_id]",
    "list(self._sessions.values())",
)
LIST_CURSOR = Mutation(
    "翻页重复返回上一页的会话",
    "session_repository.py",
    "(row.updated_at, row.id) < (position.updated_at, position.id)",
    "(row.updated_at, row.id) <= (position.updated_at, position.id)",
)
LAST_PAGE_CURSOR = Mutation(
    "最后一页仍返回游标",
    "session_service.py",
    "return rows, None",
    'return rows, "unexpected"',
)
NO_KEY = Mutation(
    "未带密钥也可以访问会话接口",
    "web/middleware.py",
    "                if owner_id is None:\n",
    "                if not values:\n"
    "                    owner_id = next(iter(self.api_keys.values()), None)\n"
    "                if owner_id is None:\n",
)
GET_OTHER = Mutation(
    "可以读取其他用户的会话",
    "session_service.py",
    "if session is None or session.owner_id != owner_id:",
    "if session is None:",
)
EXPOSE_OWNER = Mutation(
    "响应体公开了会话的归属字段",
    "web/models.py",
    "class PublicSession(BaseModel):\n    id: str\n",
    "class PublicSession(BaseModel):\n    id: str\n    owner_id: str\n",
)
MUTATIONS = (TRIM, EMPTY_TITLE, MAX_TITLE, LIST_OWNER, LIST_CURSOR, NO_KEY, GET_OTHER, EXPOSE_OWNER)
