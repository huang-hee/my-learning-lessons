"""Agent 会话用的工具函数：从前端的 JS 工具模块逐个翻译过来。

每个函数上面的注释是 JS 对照。翻译后的函数都能运行，不报错，但其中几个的结果和 JS 对照不一样。
"""


# region merge-settings
# JS 对照：
#   function mergeSettings(defaults, overrides) {
#     const merged = structuredClone(defaults);
#     for (const [key, value] of Object.entries(structuredClone(overrides))) {
#       if (isPlainObject(value) && isPlainObject(merged[key])) Object.assign(merged[key], value);
#       else merged[key] = value;
#     }
#     return merged;
#   }
def merge_settings(defaults: dict[str, object], overrides: dict[str, object]) -> dict[str, object]:
    """把 overrides 合并进 defaults，返回新的设置。值是字典的（嵌套一层）逐项合并。"""
    merged = defaults.copy()
    for key, value in overrides.items():
        base = merged.get(key)
        if isinstance(value, dict) and isinstance(base, dict):
            base.update(value)
        else:
            merged[key] = value
    return merged


# endregion merge-settings


# region append-message
# JS 对照：
#   function appendMessage(message, history = []) {
#     history.push(message);
#     return history;
#   }
def append_message(
    message: dict[str, str], history: list[dict[str, str]] = []
) -> list[dict[str, str]]:
    """把 message 加到 history 末尾并返回 history；不传 history 时开始一段新会话。"""
    history.append(message)
    return history


# endregion append-message


# region last-user-text
# JS 对照：
#   function lastUserText(messages, fallback = null) {
#     const last = messages.findLast((m) => m.role === 'user');
#     return last?.content ?? fallback;
#   }
def last_user_text(messages: list[dict[str, str]], fallback: str | None = None) -> str | None:
    """最后一条用户消息的内容；没有用户消息时返回 fallback。"""
    last = None
    for message in messages:
        if message["role"] == "user":
            last = message
    content = last["content"] if last else None
    return content or fallback


# endregion last-user-text


# region progress-percent
# JS 对照：
#   function progressPercent(done, total) {
#     if (total === 0) return 0;
#     return Math.round((done * 100) / total);
#   }
def progress_percent(done: int, total: int) -> int:
    """完成了百分之几，四舍五入到整数（.5 进位）；total 为 0 时是 0。"""
    if total == 0:
        return 0
    return round(done / total * 100)


# endregion progress-percent


# region rank-tools
# JS 对照：
#   function rankTools(calls) {
#     const counts = new Map();
#     for (const { tool } of calls) counts.set(tool, (counts.get(tool) ?? 0) + 1);
#     // ASCII 工具名按编码逐字符比较，保留大小写。
#     return [...counts].sort(([nameA, countA], [nameB, countB]) =>
#       countB - countA || (nameA < nameB ? -1 : nameA > nameB ? 1 : 0));
#   }
def rank_tools(calls: list[dict[str, str]]) -> list[tuple[str, int]]:
    """统计每个工具的调用次数：按次数从多到少排，次数相同的按工具名的码点顺序。"""
    counts: dict[str, int] = {}
    for call in calls:
        counts[call["tool"]] = counts.get(call["tool"], 0) + 1
    return sorted(counts.items(), key=lambda item: (item[1], item[0]), reverse=True)


# endregion rank-tools
