"""配图：Agent 循环的一轮，以及五种结束原因各从哪里出去。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。把 diagram-kit 的 scripts
目录加入 PYTHONPATH 后运行，在本目录生成同名 .drawio 和 .png。
"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(title_size=25, subtitle_size=16, sub_size=15, edge_label_size=15)

stem = Path(__file__).resolve().with_suffix("")
d = Diagram(
    "一轮循环有哪些出口",
    "只有执行完工具才会回到上面，其他情况都带着明确的 status 结束",
    scheme="macaron",
)

start = d.box(92, 113, 264, 56, "系统提示加用户问题", role="peach", size=19)
limit = d.box(91, 209, 266, 90, "还有步数吗？", role="apricot", shape="diamond", size=18)
request = d.box(92, 345, 264, 68, "请求模型", "带上全部历史", role="lav", size=19)
judge = d.box(91, 463, 266, 100, "judge_reply", role="apricot", shape="diamond", size=18)
tools = d.box(92, 625, 264, 68, "run_tools", "追加回复和每个调用的结果", role="lav", size=19)

limited = d.box(470, 220, 250, 68, "step_limit", "步数用完", role="peach", size=19)
failed = d.box(470, 345, 250, 68, "failed", "抛出 ModelError", role="peach", size=19)
done = d.box(470, 445, 250, 68, "completed", "写进历史，返回答复", role="mint", size=19)
stopped = d.box(
    470, 549, 250, 68, "refused / incomplete", "不写进历史，放 dropped", role="peach", size=19
)

d.edge(start, limit, src="B", dst="T")
d.edge(limit, request, "有", src="B", dst="T")
d.edge(limit, limited, "没有", src="R", dst="L")
d.edge(request, failed, "没收到回复", src="R", dst="L")
d.edge(request, judge, src="B", dst="T")
d.edge(judge, tools, "有工具调用", src="B", dst="T")
d.edge(judge, done, "完整答复", src=(0.82, 0.32), dst="L", points=[(400, 495), (400, 479)])
d.edge(judge, stopped, "其他", src=(0.82, 0.68), dst="L", points=[(400, 531), (400, 583)])
d.edge(tools, limit, src="L", dst="L", key=True, points=[(41, 659), (41, 254)])

d.save(str(stem.with_suffix(".drawio")))
d.export(
    str(stem.with_suffix(".drawio")), str(stem.with_suffix(".png")), scale=d.scale_for(4000)
)
