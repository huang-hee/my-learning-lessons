"""错误实现：每种错误在课程的实现和另一种写法上各改一处，文字不同，行为一样错。"""

from dataclasses import dataclass
from pathlib import Path
from typing import Literal

# shipped 是起始代码里的实现；rewritten 是行为相同、写法不同的实现（dev/rewritten）
type Base = Literal["shipped", "rewritten"]


@dataclass(frozen=True, slots=True)
class Edit:
    file: str
    original: str
    replacement: str


@dataclass(frozen=True, slots=True)
class Mutation:
    label: str
    shipped: Edit
    rewritten: Edit

    def apply(self, package: Path, base: Base) -> None:
        edit = self.shipped if base == "shipped" else self.rewritten
        path = package / edit.file
        source = path.read_text(encoding="utf-8")
        if source.count(edit.original) != 1:
            raise RuntimeError(f"错误实现「{self.label}」的替换点在 {base} 的 {edit.file} 中不唯一")
        path.write_text(source.replace(edit.original, edit.replacement), encoding="utf-8")


SERVICE = "session_service.py"
REPOSITORY = "session_repository.py"
LENGTH = "if not 1 <= len(title) <= 60:"

TRIM = Mutation(
    "标题保留首尾空白",
    Edit(SERVICE, "    title = title.strip()\n", ""),
    Edit(SERVICE, "trimmed = title.strip()", "trimmed = title"),
)
EMPTY_TITLE = Mutation(
    "允许空标题",
    Edit(SERVICE, LENGTH, "if not 0 <= len(title) <= 60:"),
    Edit(SERVICE, '    if trimmed == "":\n        raise reject_title()\n', ""),
)
MAX_TITLE = Mutation(
    "允许 61 字的标题",
    Edit(SERVICE, LENGTH, "if not 1 <= len(title) <= 61:"),
    Edit(SERVICE, "LONGEST = 60", "LONGEST = 61"),
)
REJECT_ONE_CHAR = Mutation(
    "拒绝 1 字的标题",
    Edit(SERVICE, LENGTH, "if not 2 <= len(title) <= 60:"),
    Edit(SERVICE, 'if trimmed == "":', "if len(trimmed) < 2:"),
)
REJECT_SIXTY_CHARS = Mutation(
    "拒绝 60 字的标题",
    Edit(SERVICE, LENGTH, "if not 1 <= len(title) <= 59:"),
    Edit(SERVICE, "if len(trimmed) > LONGEST:", "if len(trimmed) >= LONGEST:"),
)
WRONG_TITLE_FIELD = Mutation(
    "标题错误指向了别的字段",
    Edit(
        SERVICE,
        'raise invalid_request(["title"], "标题去掉',
        'raise invalid_request(["other"], "标题去掉',
    ),
    Edit(SERVICE, 'errors.invalid_request(["title"],', 'errors.invalid_request(["name"],'),
)
LIST_OWNER = Mutation(
    "列表混入其他用户的会话",
    Edit(
        REPOSITORY,
        "[row for row in self._sessions.values() if row.owner_id == owner_id]",
        "list(self._sessions.values())",
    ),
    Edit(
        REPOSITORY,
        "rows = self._rows_of.get(owner_id, [])",
        "rows = sorted((row for rows in self._rows_of.values() for row in rows), key=position_of)",
    ),
)
LIST_CURSOR = Mutation(
    "翻页重复返回上一页的会话",
    Edit(
        REPOSITORY,
        "(row.updated_at, row.id) < (position.updated_at, position.id)",
        "(row.updated_at, row.id) <= (position.updated_at, position.id)",
    ),
    Edit(
        REPOSITORY,
        "end = bisect_left(rows, (last.updated_at, last.id), key=position_of)",
        "end = 1 + bisect_left(rows, (last.updated_at, last.id), key=position_of)",
    ),
)
LAST_PAGE_CURSOR = Mutation(
    "最后一页仍返回游标",
    Edit(SERVICE, "return rows, None", 'return rows, "unexpected"'),
    Edit(SERVICE, "if has_more else None", 'if has_more else "unexpected"'),
)
NO_KEY = Mutation(
    "未带密钥也可以访问会话接口",
    Edit(
        "web/middleware.py",
        "                if owner_id is None:\n",
        "                if not values:\n"
        "                    owner_id = next(iter(self.api_keys.values()), None)\n"
        "                if owner_id is None:\n",
    ),
    Edit(
        "web/middleware.py",
        "        owner_id = None if key is None else self.owners.get(key)\n",
        "        owner_id = [*self.owners.values()][0] if key is None else self.owners.get(key)\n",
    ),
)
GET_OTHER = Mutation(
    "可以读取其他用户的会话",
    Edit(
        SERVICE,
        "if session is None or session.owner_id != owner_id:",
        "if session is None:",
    ),
    Edit(
        SERVICE,
        "if session is not None and session.owner_id == owner_id:",
        "if session is not None:",
    ),
)
EXPOSE_OWNER = Mutation(
    "响应体公开了会话的归属字段",
    Edit(
        "web/models.py",
        "class PublicSession(BaseModel):\n    id: str\n",
        "class PublicSession(BaseModel):\n    id: str\n    owner_id: str\n",
    ),
    Edit(
        "web/models.py",
        "class Named(BaseModel):\n",
        "class Named(BaseModel):\n    owner_id: str\n",
    ),
)

ALL_MUTATIONS = (
    TRIM,
    EMPTY_TITLE,
    MAX_TITLE,
    REJECT_ONE_CHAR,
    REJECT_SIXTY_CHARS,
    WRONG_TITLE_FIELD,
    LIST_OWNER,
    LIST_CURSOR,
    LAST_PAGE_CURSOR,
    NO_KEY,
    GET_OTHER,
    EXPOSE_OWNER,
)
# 示例挑有代表性的几种演示
DEMO_MUTATIONS = (
    TRIM,
    EMPTY_TITLE,
    MAX_TITLE,
    LIST_OWNER,
    LIST_CURSOR,
    NO_KEY,
    GET_OTHER,
    EXPOSE_OWNER,
)
