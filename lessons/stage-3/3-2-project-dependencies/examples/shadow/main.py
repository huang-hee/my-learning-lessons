"""脚本旁边有个 json.py。运行：uv run python examples/shadow/main.py"""

# region shadow
import json

print("导入的 json 来自：", json.__file__)
print(json.dumps({"ok": True}))
# endregion shadow
