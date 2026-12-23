"""NewType：给同是 str 的两种编号起不同的类型。"""

# region source
from typing import NewType

UserId = NewType("UserId", str)
SessionId = NewType("SessionId", str)


def delete_session(owner: UserId, session: SessionId) -> str:
    return f"{owner} 删除了 {session}"


user = UserId("u1")
session = SessionId("s9")
print(delete_session(user, session))
print(type(user), user == "u1")

delete_session(session, user)
delete_session("u1", session)
# endregion source
