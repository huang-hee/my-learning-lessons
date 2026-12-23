"""配图：一份确认从提出到用掉，卡片和执行用的是同一份内容。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(title_size=26, subtitle_size=16, node_size=19, sub_size=16, foot_size=16)
d = Diagram("一份确认的经过", "自上而下读。正文只在第 1 步由模型给出，之后都用程序存下的那份", scheme="macaron")
seq = d.seq(
    [
        ("model", "模型", "提出发布", "lav"),
        ("app", "gateway", "存下并执行", "peach"),
        ("user", "用户", "看确认卡", "key"),
        ("board", "公告板", "真正的后果", "mint"),
    ],
    x0=30,
    y0=118,
    gap=172,
    head_w=136,
)
seq.msg("model", "app", "publish_notice")
seq.note("model", "user", "查隐藏字符，认出正文里的链接，存成 Approval")
seq.msg("app", "user", "确认卡 card")
seq.msg("user", "app", "approve(编号)")
seq.note("model", "user", "先删掉这份 Approval，再查有效期和发布权限")
seq.msg("app", "board", "发布存下的正文和链接")
seq.msg("board", "app", "成功，或者没有回音", kind="ret")
seq.msg("app", "user", "published 或\nuncertain_write", kind="ret")
bottom = seq.finish()
d.footer(30, bottom + 20, "没有回音时确认已经用掉，不会自动重发，请用户去公告板核对。", w=640)
OUT = Path(__file__).with_suffix("")
d.save(str(OUT.with_suffix(".drawio")))
d.export(str(OUT.with_suffix(".drawio")), str(OUT.with_suffix(".png")), scale=d.scale_for(4000))
