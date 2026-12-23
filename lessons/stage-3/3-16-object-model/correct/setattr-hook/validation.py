"""字段只是普通对象，不写描述符：由 Model.__setattr__ 统一校验，字段表用到时再算。"""

from copy import deepcopy

REQUIRED = object()


class ValidationError(ValueError):
    def __init__(self, errors):
        self.errors = dict(errors)
        super().__init__(", ".join(f"{key}={reason}" for key, reason in self.errors.items()))


class Field:
    def __init__(self, *, default=REQUIRED):
        self.default = default

    def check(self, value):
        pass


class Text(Field):
    def __init__(self, *, max_length, default=REQUIRED):
        super().__init__(default=default)
        self.max_length = max_length

    def check(self, value):
        if not isinstance(value, str):
            raise ValueError("要字符串")
        if len(value) > self.max_length:
            raise ValueError(f"超过 {self.max_length} 个字符")


class Flag(Field):
    def check(self, value):
        if type(value) is not bool:
            raise ValueError("要布尔值")


def fields_of(cls):
    names = {}
    for owner in reversed(cls.__mro__):
        names.update(dict.fromkeys(vars(owner)))
    pairs = ((name, getattr(cls, name)) for name in names)
    return {name: item for name, item in pairs if isinstance(item, Field)}


class Model:
    def __init__(*args, **values):
        (self,) = args
        declared = fields_of(type(self))
        errors = {}
        for name in [*declared, *(extra for extra in values if extra not in declared)]:
            if name not in declared:
                errors[name] = "多余的参数"
            elif name not in values and declared[name].default is REQUIRED:
                errors[name] = "没有传"
            else:
                try:
                    given = name in values
                    setattr(self, name, values[name] if given else deepcopy(declared[name].default))
                except ValidationError as error:
                    errors.update(error.errors)
        if errors:
            raise ValidationError(errors)

    def __setattr__(self, name, value):
        field = fields_of(type(self)).get(name)
        if field is not None:
            try:
                field.check(value)
            except ValueError as error:
                raise ValidationError({name: str(error)}) from error
        super().__setattr__(name, value)

    def to_dict(self):
        return {name: vars(self)[name] for name in fields_of(type(self))}
