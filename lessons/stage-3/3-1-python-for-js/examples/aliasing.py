"""赋值、浅拷贝、深拷贝之后，改动会不会影响原来的字典。运行：uv run python examples/aliasing.py"""

import copy
from typing import Any

# region assign
defaults: dict[str, Any] = {"model": "small", "tools": {"search": True}}
same = defaults  # 赋值：给同一个字典多起一个名字
same["model"] = "large"
print("① 赋值后改 same：  ", defaults)
# endregion assign

# region shallow
defaults = {"model": "small", "tools": {"search": True}}
shallow = defaults.copy()  # 浅拷贝：外层是新字典，里面的值还是原来那些对象
shallow["model"] = "large"
shallow["tools"]["search"] = False
print("② 浅拷贝后改 shallow：", defaults)
# endregion shallow

# region deep
defaults = {"model": "small", "tools": {"search": True}}
deep = copy.deepcopy(defaults)  # 深拷贝：一层层都复制一份
deep["model"] = "large"
deep["tools"]["search"] = False
print("③ 深拷贝后改 deep：  ", defaults)
# endregion deep

# region equality
a = {"tools": ["search"]}
b = {"tools": ["search"]}
print("④ a == b：", a == b, "  a is b：", a is b, "  a is a：", a is a)
# endregion equality
