from __future__ import annotations

_MISSING = object()


class ValidationError(ValueError):
    def __init__(self, errors: dict[str, str]) -> None:
        self.errors = errors
        super().__init__("；".join(f"{name}: {message}" for name, message in errors.items()))


class Field:
    def __init__(self, *, default: object = _MISSING) -> None:
        self.default = default

    def __get__(self, instance: Model | None, owner: type[Model]) -> object:
        return None if self.default is _MISSING else self.default


class Text(Field):
    def __init__(self, *, max_length: int, default: object = _MISSING) -> None:
        super().__init__(default=default)
        self.max_length = max_length


class Flag(Field):
    pass


class Model:
    def __init__(self, **values: object) -> None:
        for name, value in values.items():
            setattr(self, name, value)

    def to_dict(self) -> dict[str, object]:
        return vars(self).copy()
