from __future__ import annotations

# region imports
from copy import deepcopy
from typing import ClassVar

# endregion imports

_MISSING = object()


class ValidationError(ValueError):
    def __init__(self, errors: dict[str, str]) -> None:
        self.errors = errors
        super().__init__("；".join(f"{name}: {message}" for name, message in errors.items()))


# region field
class Field:
    def __init__(self, *, default: object = _MISSING) -> None:
        self.default = default

    def __set_name__(self, owner: type[Model], name: str) -> None:
        self.name = name

    # region read
    def __get__(self, instance: Model | None, owner: type[Model]) -> object:
        if instance is None:
            return self
        try:
            return instance.__dict__[self.name]
        except KeyError:
            raise AttributeError(self.name) from None

    # endregion read

    def __set__(self, instance: Model, value: object) -> None:
        try:
            self.validate(value)
        except ValueError as error:
            raise ValidationError({self.name: str(error)}) from None
        instance.__dict__[self.name] = value

    def validate(self, value: object) -> None:
        """通用字段接受任意值，子类可以收紧规则。"""


# endregion field


# region field_types
class Text(Field):
    def __init__(self, *, max_length: int, default: object = _MISSING) -> None:
        super().__init__(default=default)
        self.max_length = max_length

    def validate(self, value: object) -> None:
        if not isinstance(value, str):
            raise ValueError("需要字符串")
        if len(value) > self.max_length:
            raise ValueError(f"最多 {self.max_length} 个字符")


class Flag(Field):
    def validate(self, value: object) -> None:
        if not isinstance(value, bool):
            raise ValueError("需要布尔值")


# endregion field_types


# region model
class Model:
    _fields: ClassVar[dict[str, Field]] = {}

    # region subclass
    def __init_subclass__(cls) -> None:
        super().__init_subclass__()
        fields: dict[str, Field] = {}
        # 先装入查找优先级低的字段，再让优先级高的同名声明覆盖。
        for owner in reversed(cls.__mro__):
            for name, attribute in vars(owner).items():
                if isinstance(attribute, Field):
                    fields[name] = attribute
                else:
                    fields.pop(name, None)
        cls._fields = fields

    # endregion subclass

    # region init
    def __init__(self, /, **values: object) -> None:
        errors: dict[str, str] = {}
        for name, field in self._fields.items():
            if name in values:
                value = values[name]
            elif field.default is not _MISSING:
                value = deepcopy(field.default)
            else:
                errors[name] = "必填"
                continue
            try:
                setattr(self, name, value)
            except ValidationError as error:
                errors.update(error.errors)

        for name in values:
            if name not in self._fields:
                errors[name] = "未知字段"
        if errors:
            raise ValidationError(errors)

    # endregion init

    def to_dict(self) -> dict[str, object]:
        return {name: getattr(self, name) for name in self._fields}


# endregion model
