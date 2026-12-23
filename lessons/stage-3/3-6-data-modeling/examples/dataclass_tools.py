# region source
from dataclasses import asdict, dataclass, field, replace


@dataclass(frozen=True, slots=True, kw_only=True)
class RunOptions:
    model: str
    max_steps: int = 8
    tags: list[str] = field(default_factory=list)


@dataclass(frozen=True, slots=True)
class RunPlan:
    question: str
    options: RunOptions


base = RunOptions(model="demo", tags=["日常"])
print(base)
print("相等：", base == RunOptions(model="demo", tags=["日常"]))

longer = replace(base, max_steps=20)
print("改一个字段，得到新对象：", longer.max_steps, base.max_steps)
print("列表还是同一个：", longer.tags is base.tags)

plan = asdict(RunPlan("今天的天气", base))
print("嵌套的也变成字典：", plan)
print("列表复制过了：", plan["options"]["tags"] is base.tags)
# endregion source


# region positional
build: type = RunOptions  # 故意绕开检查器，看运行时的报错
try:
    build("demo", 20)
except TypeError as error:
    print("TypeError:", error)
# endregion positional
