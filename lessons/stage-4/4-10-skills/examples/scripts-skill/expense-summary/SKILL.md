---
name: expense-summary
description: 按部门汇总报销明细。用户给出一批明细，要合计或对账时使用。
compatibility: 需要 Python 3.12 以上，不需要联网
---

# 报销明细汇总

1. 把明细整理成 JSON 数组，每项有 `department` 和 `amount`，`amount` 是字符串，例如 `"12.50"`。
2. 运行 `python scripts/sum_by_department.py`，把数组从标准输入传进去。不要自己心算。
3. 脚本报错时，按提示改正明细再运行一次。
