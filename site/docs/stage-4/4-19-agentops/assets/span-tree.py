"""配图：一次任务的步骤树，中间等过用户确认。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。把 diagram-kit 的 scripts
目录加入 PYTHONPATH 后运行，在本目录生成同名 .drawio 和 .png。
"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(title_size=25, subtitle_size=16, sub_size=16, edge_label_size=16)

stem = Path(__file__).resolve().with_suffix("")
d = Diagram(
    "一次任务记成一棵步骤树",
    "箭头从上级指向下级，下级的 parent_id 就是上级的 span_id",
    scheme="macaron",
)

ROWS = (
    (0, "run", "第一个请求：用户提问", "lav", "run_status，prompt_version"),
    (1, "model", "问一次模型", "soft", "成功还是放弃，一共花了多久"),
    (2, "request", "第 1 次请求", "peach", "出错：llm_error"),
    (2, "request", "第 2 次请求", "mint", "输入、读写缓存、输出的 token"),
    (0, "approval", "等用户确认", "apricot", "谁、同意还是拒绝、等了多久"),
    (0, "run", "第二个请求：接着跑", "lav", "run_status，prompt_version"),
    (1, "tool", "发一次公告", "soft", "call_id，tool_kind"),
    (2, "execution", "第 1 次执行", "mint", "这一次花了多久"),
)

d.text(560, 100, 340, 26, "这一步记什么", size=18, bold=True)
parents = {}
for index, (level, kind, title, role, records) in enumerate(ROWS):
    y = 134 + 76 * index
    d.box(48 + 96 * level, y, 250, 58, kind, title, role=role, size=18)
    d.text(560, y, 340, 58, records, size=18)
    if level:
        x, bottom = parents[level - 1]
        d.line(x, bottom, 48 + 96 * level, y + 29, arrow="block", points=[(x, y + 29)])
    parents[level] = (48 + 96 * level + 48, y + 58)

d.text(48, 752, 860, 30, "整棵树共用一个 run_id，两个请求各有自己的 trace_id。", size=18)
d.save(str(stem.with_suffix(".drawio")))
d.export(
    str(stem.with_suffix(".drawio")), str(stem.with_suffix(".png")), scale=d.scale_for(4000)
)
