# region models-imports
from pydantic import BaseModel, ConfigDict

# endregion models-imports


# region models
class TitleBody(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    title: str
