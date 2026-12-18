"""Agent 执行任务时的请求循环与三种终态。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(title_size=27, subtitle_size=16, sub_size=16, edge_label_size=15)

d = Diagram(
    "一次 Agent 任务怎样结束",
    "一次模型请求算一步，每一步都携带本次任务的消息历史",
    scheme="macaron",
)

start = d.box(92, 113, 244, 53, "写入用户消息", role="peach", size=20)
limit = d.box(
    91, 206, 246, 90, "还有请求次数？", role="apricot", shape="diamond", size=18
)
request = d.box(
    92, 339, 244, 68, "请求模型", "追加一条 assistant 消息", role="lav", size=20
)
judge = d.box(
    91, 455, 246, 111, "本轮回复是什么？", role="apricot", shape="diamond", size=18
)
tools = d.box(
    92, 625, 244, 68, "依次执行工具", "按调用 ID 追加结果", role="lav", size=20
)

limited = d.box(420, 218, 207, 66, "step_limit", "次数用完", role="peach", size=20)
done = d.box(420, 423, 207, 66, "completed", "收到完整答复", role="peach", size=20)
incomplete = d.box(
    420, 547, 207, 66, "incomplete", "回复尚未完成", role="peach", size=20
)

d.edge(start, limit, src="B", dst="T")
d.edge(limit, request, "有", src="B", dst="T")
d.edge(limit, limited, "无", src="R", dst="L")
d.edge(request, judge, src="B", dst="T")
d.edge(judge, tools, "工具请求", src="B", dst="T")
d.edge(
    judge, done, "完整答复", src=(0.82, 0.32), dst="L", points=[(378, 490), (378, 456)]
)
d.edge(
    judge,
    incomplete,
    "其他回复",
    src=(0.82, 0.68),
    dst="L",
    points=[(378, 530), (378, 580)],
)
d.edge(tools, limit, src="L", dst="L", key=True, points=[(41, 659), (41, 251)])

output = Path(__file__).resolve()
d.save(str(output.with_suffix(".drawio")))
d.export(
    str(output.with_suffix(".drawio")),
    str(output.with_suffix(".png")),
    scale=d.scale_for(4000),
)
