"""配图：同一个 Electron 应用从暂存到验包、发布的两条路径。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=22, sub_size=18, edge_label_size=16)

stem = Path(__file__).with_suffix("")
diagram = Diagram("Electron 产物怎么交付", "先得到本机应用包，再按用途决定后续处理", scheme="macaron")

diagram.group(24, 100, 712, 152, "构建", label_size=20)
staging = diagram.box(44, 151, 188, 66, "暂存目录", "应用所需文件", role="mint")
packager = diagram.box(286, 151, 188, 66, "Packager", "带上 Electron", role="lav")
bundle = diagram.box(528, 151, 188, 66, "应用包", ".app + app.asar", role="key")
diagram.edge(staging, packager, src="R", dst="L")
diagram.edge(packager, bundle, src="R", dst="L")

diagram.group(24, 308, 342, 320, "本节 · 本机验包", label_size=20)
diagram.group(394, 308, 342, 320, "正式 · 分发更新", label_size=20)
archive = diagram.box(66, 372, 258, 66, "生成 ZIP", "保留应用包目录结构", role="lav")
unzip = diagram.box(66, 498, 258, 66, "解压后运行", "实测加载本地页面", role="key")
sign = diagram.box(436, 372, 258, 66, "签名与公证", "完成 macOS 发布认证", role="lav")
feed = diagram.box(436, 498, 258, 66, "发布更新源", "与平台及渠道对应", role="mint")
diagram.edge(bundle, archive, src="BL", dst="T", points=[(575, 278), (195, 278)])
diagram.edge(bundle, sign, src="BR", dst="T", points=[(669, 295), (565, 295)])
diagram.edge(archive, unzip, src="B", dst="T")
diagram.edge(sign, feed, src="B", dst="T")

diagram.legend(24, 661, [("mint", "输入、元数据"), ("lav", "产物处理"), ("key", "可运行产物")])
diagram.footer(24, 704, "读图：左侧体验本机包，右侧准备发给用户的正式更新。", w=720)
diagram.save(str(stem.with_suffix(".drawio")))
diagram.export(str(stem.with_suffix(".drawio")), str(stem.with_suffix(".png")), scale=diagram.scale_for(4000))
