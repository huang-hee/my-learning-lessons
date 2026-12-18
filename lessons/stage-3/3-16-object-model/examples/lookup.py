from types import MethodType


# region example
class Note:
    @property
    def title(self) -> str:
        return "从 property 读取"

    def label(self) -> str:
        return "调用类上的方法"

    def __getattr__(self, name: str) -> str:
        return f"{name} 缺失"


note = Note()
bound = note.label
print(bound())
print(isinstance(bound, MethodType) and bound.__self__ is note)
print(Note.label(note))

vars(note).update(title="实例标题", label="实例标签")
print(note.title, "/", note.label)
print(note.summary)
# endregion example
