"""普通类按继承关系检查：长得一样也不算同一种类型。"""


# region source
class Session:
    def __init__(self, title: str) -> None:
        self.title = title


class Draft:
    def __init__(self, title: str) -> None:
        self.title = title


def rename(session: Session, title: str) -> None:
    session.title = title


draft = Draft("旧标题")
rename(draft, "新标题")
print(draft.title)
# endregion source
