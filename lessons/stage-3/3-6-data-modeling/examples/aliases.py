# region base
from pydantic import AliasChoices, BaseModel, ConfigDict, Field, ValidationError
from pydantic.alias_generators import to_camel


class ApiModel(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, validate_by_name=True)


class RenameSession(ApiModel):
    session_id: str
    new_title: str


# endregion base


# region both-ways
body = RenameSession.model_validate({"sessionId": "s1", "newTitle": "周报"})
print(body.new_title)
print("默认输出：", body.model_dump())
print("按别名输出：", body.model_dump(by_alias=True))
print("代码里用原名创建：", RenameSession(session_id="s2", new_title="日报").session_id)
# endregion both-ways


# region strict-alias
class OnlyAlias(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel)

    session_id: str


try:
    OnlyAlias.model_validate({"session_id": "s1"})
except ValidationError as error:
    issue = error.errors()[0]
    print("没开 validate_by_name：", issue["loc"], issue["msg"])
# endregion strict-alias


# region one-side
class Usage(BaseModel):
    # 两家模型服务的叫法不同，读哪个都行；发给前端时统一叫 inputTokens
    input_tokens: int = Field(
        validation_alias=AliasChoices("prompt_tokens", "input_tokens"),
        serialization_alias="inputTokens",
    )


for payload in ({"prompt_tokens": 12}, {"input_tokens": 30}):
    usage = Usage.model_validate(payload)
    print(payload, "→", usage.model_dump(by_alias=True))
# endregion one-side
