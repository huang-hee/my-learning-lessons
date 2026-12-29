"""诊断记录。照 incident.txt 填，每处故障一行：第几行、desk.py 里的哪个函数、原因代码。

行号填「记下来的事第一次和应该发生的事对不上」的那一行，不是用户报上来的那一行。

原因代码从这里选：
    loop_blocked        同步调用占住了事件循环
    pool_exhausted      线程池用完了，新的调用排不进去
    slot_leaked         名额借出去以后没有还
    slot_released_early 名额还了，占着它的调用还没有结束
    cut_before_filter   先取前几名，再去掉读不到的
    filter_missing      没有按权限过滤
"""

# region diagnosis
HEALTH_TIMEOUT = (7, "readable", "loop_blocked")  # 健康检查超时，负载均衡把实例摘掉了
MODEL_REFUSED = (48, "ask_model", "slot_released_early")  # 模型服务返回 429，用户看到 502
NO_EVIDENCE = (78, "find", "cut_before_filter")  # lin 问住宿标准，回答没有找到依据
# endregion diagnosis
