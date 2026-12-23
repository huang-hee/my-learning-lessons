"""配图：调研和写作怎样交接，每一处会在什么情况下停住。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。把 diagram-kit 的 scripts
目录加入 PYTHONPATH 后运行，在本目录生成同名 .drawio 和 .png。
"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(title_size=25, subtitle_size=16, node_size=19, sub_size=15, edge_label_size=16)

stem = Path(__file__).resolve().with_suffix("")
d = Diagram("两处交接，两道检查", "左边是工作流的步骤，右边是不能往下走时的结果", scheme="macaron")

route = d.box(170, 108, 220, 92, "mode", role="apricot", shape="diamond")
brief = d.box(40, 270, 180, 66, "查手册", "brief", role="mint")
both = d.box(260, 270, 180, 66, "同时查手册和问答", "compare", role="mint", size=17)
gather = d.box(110, 410, 260, 70, "证据齐不齐", "合并时手册在前、问答在后", role="apricot")
write = d.box(110, 550, 260, 70, "写作", "收到原请求和全部证据", role="key")
check = d.box(110, 690, 260, 70, "核对稿件", "去重，再查原文、来源和遗漏", role="apricot")
done = d.box(110, 830, 260, 66, "Report", "items 和 missing", role="lav")

unknown = d.box(560, 121, 270, 66, "ValueError", "没有这条路线", role="peach")
failed = d.box(560, 260, 270, 86, "调研的错误", "再试一次仍失败，另一路取消", role="peach")
missing = d.box(560, 412, 270, 66, "Rejected", "missing 写明没查到哪一路", role="peach")
rejected = d.box(560, 692, 270, 66, "Rejected", "missing 写明漏了哪一路", role="peach")

d.edge(route, brief, src="L", dst="T", points=[(130, 154)])
d.edge(route, both, src="B", dst="T", points=[(280, 235), (350, 235)])
d.edge(route, unknown, "其他", src="R", dst="L")
d.edge(brief, gather, src="B", dst=(0.2, 0), points=[(130, 380), (162, 380)])
d.edge(both, gather, src="B", dst=(0.8, 0), points=[(350, 380), (318, 380)])
d.edge(both, failed, "读不出来", src="R", dst="L")
d.edge(gather, write, "齐了，或允许缺口", src="B", dst="T")
d.edge(gather, missing, "缺了一路", src="R", dst="L")
d.edge(write, check, src="B", dst="T")
d.edge(check, done, "通过", src="B", dst="T")
d.edge(check, rejected, "没通过", src="R", dst="L")

d.save(str(stem.with_suffix(".drawio")))
d.export(
    str(stem.with_suffix(".drawio")), str(stem.with_suffix(".png")), scale=d.scale_for(4000)
)
