"""在 __new__ 里先校验全部输入、再创建实例，字段表由父类的表逐个合并。"""

import copy
from itertools import chain

UNSET = type("Unset", (), {})()


class ValidationError(ValueError):
    errors: dict

    @classmethod
    def of(cls, errors):
        error = cls("、".join(f"{name}（{reason}）" for name, reason in errors.items()))
        error.errors = errors
        return error


class Field:
    kind: type = object
    message = ""

    def __init__(self, *, default=UNSET):
        self.default = default

    def __set_name__(self, owner, name):
        self.name = name

    def reasons(self, value):
        if not isinstance(value, self.kind):
            yield self.message

    def __get__(self, note, owner):
        if note is None:
            return self
        try:
            return vars(note)[self.name]
        except KeyError as error:
            raise AttributeError(f"{self.name} 还没有值") from error

    def __set__(self, note, value):
        for reason in self.reasons(value):
            raise ValidationError.of({self.name: reason})
        vars(note)[self.name] = value


class Text(Field):
    kind, message = str, "只收字符串"

    def __init__(self, *, max_length, default=UNSET):
        super().__init__(default=default)
        self.limit = max_length

    def reasons(self, value):
        yield from super().reasons(value)
        if isinstance(value, str) and len(value) > self.limit:
            yield f"不能超过 {self.limit} 个字"


class Flag(Field):
    kind, message = bool, "只收布尔值"


class Model:
    def __init_subclass__(cls):
        super().__init_subclass__()
        cls.schema = {}
        for owner in chain(reversed(cls.__mro__[1:]), [cls]):
            for name, member in vars(owner).items():
                if isinstance(member, Field):
                    cls.schema[name] = member
                elif name in cls.schema:
                    del cls.schema[name]

    def __new__(cls, /, **values):
        ready, errors = {}, {}
        for name, field in cls.schema.items():
            ready[name] = values[name] if name in values else copy.deepcopy(field.default)
            if name not in values and field.default is UNSET:
                errors[name] = "必填"
            else:
                for reason in field.reasons(ready[name]):
                    errors[name] = reason
        errors.update({name: "没有声明" for name in values if name not in cls.schema})
        if errors:
            raise ValidationError.of(errors)
        note = super().__new__(cls)
        vars(note).update(ready)
        return note

    def __init__(self, /, **values):
        """值在 __new__ 里已经写好。"""

    def to_dict(self):
        return {name: getattr(self, name) for name in self.schema}
