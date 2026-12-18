"""同一份差旅查询状态在手写循环和 LangGraph 中的走向。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram  # type: ignore[import-not-found]

TOKENS.update(node_size=16, sub_size=13, edge_label_size=13, band_size=17)
name = Path(__file__).with_suffix("")
d = Diagram(
    "同一套停止规则，两种调度写法",
    "模型和工具共用，左右两栏都从检查轮数开始",
    scheme="macaron",
    x0=24,
)

for x, title, lines in (
    (24, "手写循环", ("while 循环顶部", "循环中调用模型", "循环中调用工具")),
    (363, "LangGraph", ("guard 节点", "model 节点", "tool 节点")),
):
    d.group(x, 110, 320, 371)
    d.band(x, 110, 320, 38, title, label_w=320)
    main_x = x + 28
    result_x = x + 214
    budget = d.box(main_x, 169, 126, 66, "检查轮数", lines[0], role="lav")
    model = d.box(main_x, 278, 126, 66, "问模型", lines[1], role="lav")
    tool = d.box(main_x, 387, 126, 66, "查询制度", lines[2], role="lav")
    exhausted = d.box(result_x, 169, 96, 66, "停止", "budget", role="peach", shape="pill")
    done = d.box(result_x, 278, 96, 66, "回答", "done", role="mint", shape="pill")
    failed = d.box(result_x, 387, 96, 66, "停止", "tool_error", role="peach", shape="pill")
    d.edge(budget, model, "还有额度", src="B", dst="T")
    d.edge(budget, exhausted, "已耗尽", src="R", dst="L")
    d.edge(model, tool, "要求查询", src="B", dst="T")
    d.edge(model, done, "直接回答", src="R", dst="L")
    d.edge(tool, failed, "查询失败", src="R", dst="L")
    d.edge(
        tool,
        budget,
        src="L",
        dst="L",
        points=[(x + 14, 420), (x + 14, 202)],
    )
    d.text(x + 26, 456, 253, 19, "查询成功后，写入结果并回到顶部", size=13)

d.legend(24, 498, [("lav", "执行步骤"), ("mint", "成功终态"), ("peach", "停止终态")])
d.footer(24, 526, "读图：往下是继续执行，往右是本次运行结束，左侧回线进入下一轮。", w=658)
d.save(str(name.with_suffix(".drawio")))
d.export(str(name.with_suffix(".drawio")), str(name.with_suffix(".png")), scale=d.scale_for(4000))
