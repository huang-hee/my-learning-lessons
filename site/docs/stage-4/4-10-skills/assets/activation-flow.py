"""配图：模型自己激活和用户点名激活，消息怎样进出。

将 diagram-kit 的 scripts 目录加入 PYTHONPATH，再运行本脚本。
同目录生成可编辑的 .drawio 和预览用的 .png。
"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=16, sub_size=13, edge_size=14)
base = Path(__file__).resolve().with_name("activation-flow")
diagram = Diagram(
    "正文怎样到达模型",
    "模型只提出调用，读文件的一直是程序",
    scheme="macaron",
)
seq = diagram.seq(
    [
        ("user", "用户", None, "actor"),
        ("app", "你的程序", "循环和 SkillSession", "lav"),
        ("model", "模型", None, "ext"),
    ],
    x0=60,
    y0=120,
    gap=290,
)
seq.frag("一", "模型激活", "user", "model")
seq.msg("user", "app", "餐费最多报多少？")
seq.msg("app", "model", "提问 + 工具定义（候选目录）")
seq.msg("model", "app", "调用 activate_skill", kind="ret")
seq.self_msg("app", "检查名称，读正文")
seq.msg("app", "model", "工具结果：正文 + 资料文件名")
seq.msg("model", "app", "主办方包不包餐？", kind="ret")
seq.msg("app", "user", "主办方包不包餐？", kind="ret")
seq.end()
seq.frag("二", "用户点名", "user", "model")
seq.msg("user", "app", "/travel-helpdesk …")
seq.self_msg("app", "认出名称，读正文")
seq.msg("app", "model", "用户消息：正文 + 提问")
seq.end()
bottom = seq.finish()
diagram.footer(60, bottom + 24, "读图：实线是请求和提问，虚线是回复。点名时少一次请求，也不靠模型判断该不该用。", w=720)
diagram.save(str(base.with_suffix(".drawio")))
diagram.export(
    str(base.with_suffix(".drawio")),
    str(base.with_suffix(".png")),
    scale=diagram.scale_for(4000),
)
