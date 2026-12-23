# region source
from pydantic import BaseModel, ValidationError


class Loose(BaseModel):
    count: int = 0
    title: str = ""
    debug: bool = False


def show(field: str, *values: object) -> None:
    for value in values:
        try:
            result = getattr(Loose.model_validate({field: value}), field)
        except ValidationError:
            result = "拒绝"
        print(f"{field} ← {value!r}：{result}")


show("count", "12", "12.0", 12.0, True, 12.5, "", None)
show("title", 7)
show("debug", "false", "no", 0, "", 2)
# endregion source
