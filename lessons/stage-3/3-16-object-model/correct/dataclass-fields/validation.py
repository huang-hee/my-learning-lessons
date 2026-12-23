"""内部状态用 dataclass 写字段，__init_subclass__ 沿 MRO 合并字段表，错误由生成器逐个给出。"""

from collections.abc import Callable
from copy import deepcopy
from dataclasses import dataclass
from dataclasses import field as slot
from typing import Any


class ValidationError(ValueError):
    def __init__(self, errors):
        self.errors = errors


@dataclass(eq=False)
class Field:
    default: Any = slot(default=..., kw_only=True)
    name: str = slot(default="", init=False)
    accepts: Callable[[Any], str] = slot(default_factory=lambda: lambda _: "", init=False)

    def __set_name__(self, _, name):
        self.name = name

    def __get__(self, obj, _=None):
        if obj is None:
            return self
        if self.name in obj.__dict__:
            return obj.__dict__[self.name]
        raise AttributeError(f"{self.name} 还没有值")

    def __set__(self, obj, value):
        if bad := self.accepts(value):
            raise ValidationError({self.name: bad})
        obj.__dict__.update({self.name: value})


class Text(Field):
    def __init__(self, *, max_length, default=...):
        super().__init__(default=default)
        self.max_length = max_length
        self.accepts = self._accepts

    def _accepts(self, value):
        ok = isinstance(value, str) and len(value) <= self.max_length
        return "" if ok else f"要不超过 {self.max_length} 字的字符串"


class Flag(Field):
    def __init__(self, *, default=...):
        super().__init__(default=default)
        self.accepts = lambda value: "" if type(value) is bool else "只能是 True 或 False"


class Model:
    _table = {}

    def __init_subclass__(cls, **kw):
        super().__init_subclass__(**kw)
        merged = {}
        for klass in cls.__mro__[-1::-1]:
            merged = merged | vars(klass)
        cls._table = {k: v for k, v in merged.items() if isinstance(v, Field)}

    def __init__(self, /, **given):
        table = type(self)._table

        def problems():
            for name in dict.fromkeys([*table, *given]):
                try:
                    if name not in table:
                        yield name, "多余"
                    elif name in given:
                        setattr(self, name, given[name])
                    elif table[name].default is ...:
                        yield name, "必填"
                    else:
                        setattr(self, name, deepcopy(table[name].default))
                except ValidationError as error:
                    yield from error.errors.items()

        if found := dict(problems()):
            raise ValidationError(found)

    def to_dict(self):
        return dict((name, self.__dict__[name]) for name in type(self)._table)
