# region diagnosis
# 次数来自 python3 profile_request.py --mine，换一份样本就要换成那一份的数字。
LABEL_LOOKUP = ("same_session", 22338, "repeat_scan")
MESSAGE_READS = ("list_messages", 522, "per_session_query")
POLICY_READS = ("load_policy", 522, "owner_policy_in_loop")
# endregion diagnosis
