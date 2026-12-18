"""虚构差旅场景的固定回放数据。答案、耗时和用量均为造好的记录。"""

from ops import Answer, Case, Feedback, Replay, Result, Run

# 提示词文本仅供查阅。回放读取预先编好的结果，不调用或模拟采样。
# region prompts
PROMPTS = {
    "prompt-v1": "用简短的句子回答差旅问题，并注明来源。",
    "prompt-v2": "只根据现行差旅制度回答，逐条给出章节编号。证据不足时拒答。",
}
# endregion prompts

# region example-cases
CASES = (
    Case("hotel", "现行制度的住宿上限是多少？", Answer("每晚 650 元", "travel-v2#hotel")),
    Case("deadline", "差旅结束后最晚多久报销？", Answer("15 个自然日", "travel-v2#deadline")),
    Case("meal", "餐费每人每天的上限是多少？", Answer("每人每天 100 元", "travel-v2#meal")),
    Case("receipt", "报销差旅费要电子发票吗？", Answer("需要电子发票", "travel-v2#receipt")),
    Case("wifi", "家里的网络费可以报销吗？", Answer(None, None)),
)
# endregion example-cases

# 故意把候选记录打乱，用 case_id 配对。
# region example-results
BASELINE_RESULTS = (
    Result("hotel", Answer("每晚 500 元", "travel-v1#hotel"), 68, 12),
    Result("deadline", Answer("15 个自然日", "travel-v2#deadline"), 69, 11),
    Result("meal", Answer(None, None), 65, 5),
    Result("receipt", Answer("需要电子发票", "travel-v2#receipt"), 60, 8),
    Result("wifi", Answer(None, None), 40, 5),
)
CANDIDATE_RESULTS = (
    Result("receipt", Answer("需要电子发票", "travel-v2#receipt"), 81, 8),
    Result("wifi", Answer(None, None), 80, 5),
    Result("hotel", Answer("每晚 650 元", "travel-v2#hotel"), 98, 12),
    Result("meal", Answer("每人每天 100 元", "travel-v2#meal"), 98, 12),
    Result("deadline", Answer("15 个工作日", "travel-v2#deadline"), 84, 11),
)
# endregion example-results

BASELINE = Replay("prompt-v1", "offline-fixture", "travel-v2", "eval-1", "fixed", BASELINE_RESULTS)
CANDIDATE = Replay(
    "prompt-v2", "offline-fixture", "travel-v2", "eval-1", "fixed", CANDIDATE_RESULTS
)

RUNS = (
    Run(
        "run-42",
        "prompt-v2",
        "offline-fixture",
        "travel-v2",
        52,
        12,
        0,
        False,
        None,
        "虚构来信：请用 example.invalid 联系我",
        "",
        "虚构原始异常：内部索引 unavailable",
    ),
    Run(
        "run-43",
        "prompt-v1",
        "offline-fixture",
        "travel-v2",
        48,
        10,
        35,
        True,
        True,
        "虚构来信：住宿多少钱？",
        "每晚 500 元",
        "",
    ),
)

FEEDBACK = (
    Feedback("run-42", False, "虚构反馈：页面出错"),
    Feedback("run-43", False, "虚构反馈：答案过期"),
    Feedback("run-missing", False, "虚构反馈：找不到记录"),
)
