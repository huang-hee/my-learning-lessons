"""配图：出错之后怎样选，重试这一步、告诉模型、停下核对、整个任务放弃。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。把 diagram-kit 的 scripts
目录加入 PYTHONPATH 后运行，在本目录生成同名 .drawio 和 .png。
"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(title_size=25, subtitle_size=16, sub_size=15, edge_label_size=15)

stem = Path(__file__).resolve().with_suffix("")
d = Diagram(
    "出错之后走哪条路",
    "先分清是模型请求还是工具，再问重复一次会不会有害",
    scheme="macaron",
)

model = d.box(60, 113, 300, 60, "模型请求失败", "没有收到回复", role="lav", size=19)
tool = d.box(480, 113, 300, 60, "工具失败", role="lav", size=19)

temporary = d.box(70, 225, 280, 96, "是临时错误吗？", role="apricot", shape="diamond", size=18)
afford = d.box(70, 385, 280, 96, "还等得起吗？", role="apricot", shape="diamond", size=18)
replied = d.box(490, 225, 280, 96, "收到结果了吗？", role="apricot", shape="diamond", size=18)
repeatable = d.box(490, 385, 280, 96, "重复执行有害吗？", role="apricot", shape="diamond", size=18)

retry = d.box(280, 560, 280, 72, "重试这一步", "多记一行账，工具沿用原来的键", role="mint", size=19)
giveup = d.box(20, 560, 230, 72, "整个任务放弃", "failed", role="peach", size=19)
tell = d.box(850, 237, 230, 72, "告诉模型", "写成一条 error 结果", role="mint", size=19)
verify = d.box(850, 397, 230, 72, "停下核对", "uncertain_write", role="peach", size=19)

d.edge(model, temporary, src="B", dst="T")
d.edge(temporary, afford, "是", src="B", dst="T")
d.edge(temporary, giveup, "不是", src="L", dst=(0.12, 0), points=[(47, 273)])
d.edge(afford, giveup, "等不起", src="B", dst=(0.82, 0), points=[(210, 520), (208, 520)])
d.edge(afford, retry, "等得起", src="R", dst=(0.3, 0), points=[(364, 433)])
d.edge(tool, replied, src="B", dst="T")
d.edge(replied, tell, "明确失败", src="R", dst="L")
d.edge(replied, repeatable, "没有回应", src="B", dst="T")
d.edge(repeatable, verify, "有害", src="R", dst="L")
d.edge(repeatable, retry, "无害", src="L", dst=(0.75, 0), points=[(490, 433)])

d.panel(
    610,
    545,
    470,
    "三个判断",
    [
        "临时错误：断线、超时、限流、服务端 5xx",
        "等得起：还有重试次数，要等的时间没到总时限",
        "无害：只读，或者对方认幂等键",
    ],
)
used_up = d.box(280, 700, 280, 60, "重试用完，还是不行", role="apricot", size=18)
d.edge(retry, used_up, src="B", dst="T")
d.panel(
    610,
    680,
    470,
    "重试用完之后",
    [
        "模型请求：整个任务放弃，failed",
        "只读的工具：告诉模型查不到，由它换个办法",
        "认幂等键的写入：停下核对，uncertain_write",
    ],
)
d.save(str(stem.with_suffix(".drawio")))
d.export(
    str(stem.with_suffix(".drawio")), str(stem.with_suffix(".png")), scale=d.scale_for(4000)
)
