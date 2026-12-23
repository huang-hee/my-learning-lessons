"""值存在实例上带下划线的属性里，规则写成传给字段的检查函数，字段表用列表保存。"""

import json
from collections.abc import Callable

_ABSENT = object()


class ValidationError(ValueError):
    def __init__(self, errors: dict[str, str]) -> None:
        super().__init__(json.dumps(errors, ensure_ascii=False))
        self.errors = errors


class Field:
    def __init__(
        self, *, default: object = _ABSENT, check: Callable[[object], str] | None = None
    ) -> None:
        self.default = default
        self.check = check or (lambda value: "")

    def __set_name__(self, owner: type, name: str) -> None:
        self.name, self.slot = name, f"_{name}"

    def __get__(self, instance: object, owner: type | None = None) -> object:
        return self if instance is None else getattr(instance, self.slot)

    def __set__(self, instance: object, value: object) -> None:
        if reason := self.check(value):
            raise ValidationError({self.name: reason})
        setattr(instance, self.slot, value)

    def fresh_default(self) -> object:
        return copy_nested(self.default)


def copy_nested(value: object) -> object:
    match value:
        case dict():
            return {key: copy_nested(item) for key, item in value.items()}
        case list():
            return [copy_nested(item) for item in value]
        case _:
            return value


def Text(*, max_length: int, default: object = _ABSENT) -> Field:  # noqa: N802
    def check(value: object) -> str:
        if not isinstance(value, str):
            return "不是文字"
        return "" if len(value) <= max_length else f"长度 {len(value)}，上限 {max_length}"

    return Field(default=default, check=check)


def Flag(*, default: object = _ABSENT) -> Field:  # noqa: N802
    return Field(
        default=default, check=lambda value: "" if isinstance(value, bool) else "不是布尔值"
    )


class Model:
    _fields: list[Field] = []

    def __init_subclass__(cls, **options: object) -> None:
        super().__init_subclass__(**options)
        order: list[str] = []
        for owner in reversed(cls.__mro__):
            order += [name for name in vars(owner) if name not in order]
        members = [getattr(cls, name) for name in order]
        cls._fields = [member for member in members if isinstance(member, Field)]

    def __init__(self, /, **values: object) -> None:
        errors: dict[str, str] = {}
        for field in self._fields:
            if field.name in values:
                value = values.pop(field.name)
            elif field.default is _ABSENT:
                errors[field.name] = "必须提供"
                continue
            else:
                value = field.fresh_default()
            try:
                field.__set__(self, value)
            except ValidationError as error:
                errors.update(error.errors)
        errors.update(dict.fromkeys(values, "不认识的字段"))
        if errors:
            raise ValidationError(errors)

    def to_dict(self) -> dict[str, object]:
        return {field.name: field.__get__(self) for field in self._fields}
