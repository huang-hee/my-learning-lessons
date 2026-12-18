# #region validators
from typing import Annotated, Literal, Self

from pydantic import (
    BaseModel,
    Field,
    TypeAdapter,
    ValidationError,
    field_validator,
    model_validator,
)


class RangeSearch(BaseModel):
    start: int
    end: int
    label: str = Field(default="未命名", serialization_alias="displayLabel")

    @field_validator("label")
    @classmethod
    def clean_label(cls, value: str) -> str:
        return value.strip()

    @model_validator(mode="after")
    def check_range(self) -> Self:
        if self.end < self.start:
            raise ValueError("end 不能比 start 小")
        return self


# #endregion validators


# #region union
class ByRange(BaseModel):
    kind: Literal["range"]
    query: RangeSearch


class ById(BaseModel):
    kind: Literal["id"]
    item_id: str


Search = Annotated[ByRange | ById, Field(discriminator="kind")]
adapter = TypeAdapter(Search)
# #endregion union


# #region probe
def show() -> None:
    result = adapter.validate_python(
        {"kind": "range", "query": {"start": 2, "end": 6, "label": " 本周 "}}
    )
    print(result.model_dump(by_alias=True))
    try:
        adapter.validate_python({"kind": "range", "query": {"start": 6, "end": 2}})
    except ValidationError as error:
        print(error.errors()[0]["msg"])


# #endregion probe


if __name__ == "__main__":
    show()
