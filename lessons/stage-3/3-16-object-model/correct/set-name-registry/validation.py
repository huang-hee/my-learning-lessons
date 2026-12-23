"""字段在 __set_name__ 里向类登记，值统一放在实例的一个字典里，校验器用函数组合。"""

import copy

_MISSING = object()


class ValidationError(ValueError):
    def __init__(self, errors):
        super().__init__(str(errors))
        self.errors = dict(errors)


def text_rule(limit):
    def rule(value):
        match value:
            case str() if len(value) <= limit:
                return None
            case str():
                return f"太长，最多 {limit}"
            case _:
                return "不是字符串"

    return rule


def bool_rule(value):
    return None if isinstance(value, bool) else "不是布尔"


class Field:
    def __init__(self, *, default=_MISSING, rules=()):
        self.default, self.rules = default, tuple(rules)

    def __set_name__(self, owner, name):
        self.name = name
        if "_own" not in vars(owner):
            owner._own = []
        owner._own.append(name)

    def __get__(self, instance, owner=None):
        if instance is None:
            return self
        bag = vars(instance).get("_bag", {})
        if self.name not in bag:
            raise AttributeError(self.name)
        return bag[self.name]

    def __set__(self, instance, value):
        for rule in self.rules:
            if (reason := rule(value)) is not None:
                raise ValidationError({self.name: reason})
        vars(instance).setdefault("_bag", {})[self.name] = value


class Text(Field):
    def __init__(self, *, max_length, default=_MISSING):
        super().__init__(default=default, rules=[text_rule(max_length)])


class Flag(Field):
    def __init__(self, *, default=_MISSING):
        super().__init__(default=default, rules=[bool_rule])


class Model:
    @classmethod
    def fields(cls):
        order = []
        for base in cls.__mro__[::-1]:
            order += [n for n in vars(base).get("_own", ()) if n not in order]
        # 当前类实际看得到的成员还是字段，才算字段。
        return [getattr(cls, n) for n in order if isinstance(getattr(cls, n), Field)]

    def __init__(self, /, **values):
        fields = self.fields()
        problems = {n: "没有这个字段" for n in values.keys() - {f.name for f in fields}}
        for field in fields:
            if field.name in values:
                value = values[field.name]
            elif field.default is _MISSING:
                problems[field.name] = "缺少"
                continue
            else:
                value = copy.deepcopy(field.default)
            try:
                field.__set__(self, value)
            except ValidationError as error:
                problems |= error.errors
        if problems:
            raise ValidationError(problems)

    def to_dict(self):
        return {f.name: f.__get__(self) for f in self.fields()}
