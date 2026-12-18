# region diagnosis
# 次数来自 --size 100 的三次列表请求。
LABEL_LOOKUP = ("same_session", 14175, "repeat_scan")
MESSAGE_READS = ("list_messages", 300, "per_session_query")
POLICY_READS = ("load_policy", 300, "owner_policy_in_loop")
# endregion diagnosis
