"""元类收集字段，值存在字段对象的弱引用字典里，不占用实例字典。"""

import copy
from weakref import WeakKeyDictionary

NOTHING = object()


class ValidationError(ValueError):
    def __init__(self, errors):
        super().__init__(errors)
        self.errors = errors


class Field:
    def __init__(self, *, default=NOTHING):
        self.default = default
        self.values = WeakKeyDictionary()

    def __set_name__(self, owner, name):
        self.name = name

    def __get__(self, instance, owner=None):
        if instance is None:
            return self
        if instance not in self.values:
            raise AttributeError(self.name)
        return self.values[instance]

    def __set__(self, instance, value):
        problem = self.problem(value)
        if problem:
            raise ValidationError({self.name: problem})
        self.values[instance] = value

    def problem(self, value):
        return None


class Text(Field):
    def __init__(self, *, max_length, default=NOTHING):
        super().__init__(default=default)
        self.max_length = max_length

    def problem(self, value):
        if type(value) is not str:
            return "应为文字"
        return "太长" if len(value) > self.max_length else None


class Flag(Field):
    def problem(self, value):
        return None if value is True or value is False else "应为 True 或 False"


class ModelType(type):
    def __init__(cls, name, bases, namespace):
        super().__init__(name, bases, namespace)
        names = dict.fromkeys(name for owner in cls.__mro__[::-1] for name in vars(owner))
        found = {name: cls.__lookup(name) for name in names}
        cls.fields = {name: item for name, item in found.items() if isinstance(item, Field)}

    def __lookup(cls, name):
        return next(vars(owner)[name] for owner in cls.__mro__ if name in vars(owner))


class Model(metaclass=ModelType):
    def __init__(self, /, **values):
        errors = {name: "没有这个字段" for name in values.keys() - self.fields.keys()}
        for name, field in self.fields.items():
            value = values.get(name, NOTHING)
            if value is NOTHING:
                value = copy.deepcopy(field.default) if field.default is not NOTHING else NOTHING
            if value is NOTHING:
                errors[name] = "缺少"
                continue
            try:
                setattr(self, name, value)
            except ValidationError as error:
                errors |= error.errors
        if errors:
            raise ValidationError(errors)

    def to_dict(self):
        return {name: getattr(self, name) for name in self.fields}
