# region source
import json
from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, ConfigDict, ValidationError


class Reminder(BaseModel):
    model_config = ConfigDict(strict=True)

    id: UUID
    at: datetime


raw = '{"id":"0b8f6f0e-6c0f-4a53-9d5e-1a2b3c4d5e6f","at":"2026-03-05T16:00:00+08:00"}'

reminder = Reminder.model_validate_json(raw)
print("model_validate_json：", type(reminder.at).__name__, type(reminder.id).__name__)

try:
    Reminder.model_validate(json.loads(raw))
except ValidationError as error:
    for issue in error.errors():
        print("model_validate：", issue["loc"][0], issue["msg"])
# endregion source


# region still-strict
class Limits(BaseModel):
    model_config = ConfigDict(strict=True)

    max_steps: int


try:
    Limits.model_validate_json('{"max_steps":"8"}')
except ValidationError as error:
    print("JSON 里的数字字符串：", error.errors()[0]["msg"])
# endregion still-strict
