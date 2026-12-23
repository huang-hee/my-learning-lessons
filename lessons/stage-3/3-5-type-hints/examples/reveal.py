"""用 reveal_type 看 mypy 推断出的类型。"""

# region source
from typing import reveal_type

roles = ["user", "assistant"]
lengths = {role: len(role) for role in roles}
longest = max(roles, key=len, default=None)

reveal_type(roles)
reveal_type(lengths)
reveal_type(longest)
# endregion source
