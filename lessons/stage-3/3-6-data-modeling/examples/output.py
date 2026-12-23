# region models
import json
from datetime import UTC, datetime
from uuid import UUID

from pydantic import BaseModel, computed_field


class SessionBody(BaseModel):
    id: UUID
    title: str
    created_at: datetime
    archived_at: datetime | None = None

    @computed_field  # type: ignore[prop-decorator]
    @property
    def is_archived(self) -> bool:
        return self.archived_at is not None


# endregion models


# region modes
session = SessionBody(
    id=UUID("0b8f6f0e-6c0f-4a53-9d5e-1a2b3c4d5e6f"),
    title="周报",
    created_at=datetime(2026, 3, 5, 8, tzinfo=UTC),
)
data = session.model_dump()
print(data)
try:
    json.dumps(data)
except TypeError as error:
    print("TypeError:", error)
print(json.dumps(session.model_dump(mode="json"), ensure_ascii=False))
print(session.model_dump_json())
# endregion modes


# region trim
print(session.model_dump_json(exclude_none=True, exclude={"id", "created_at"}))


class SessionPatch(BaseModel):
    title: str | None = None
    note: str | None = None


for raw in ('{"title":"日报"}', '{"title":"日报","note":null}'):
    patch = SessionPatch.model_validate_json(raw)
    print(raw, "→", patch.model_dump(), "只看传了的：", patch.model_dump(exclude_unset=True))
# endregion trim
