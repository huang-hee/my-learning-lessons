"""绘制编辑器诊断和保存校验的两条路径。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=22, sub_size=17)
output = Path(__file__).resolve().with_suffix("")
diagram = Diagram(
    "同一份草稿，两条校验路径",
    "诊断帮助定位错误，保存检查点击时的文本",
    scheme="macaron",
)
draft = diagram.box(350, 120, 300, 82, "草稿文本", "nightlyLimitYuan = 980", role="ok")
worker = diagram.box(52, 262, 408, 82, "JSON worker", "异步读取模型并匹配 Schema", role="lav")
validate = diagram.box(540, 262, 408, 82, "validateDraft", "点击保存时同步校验最新文本", role="lav")
markers = diagram.box(52, 414, 408, 82, "在编辑器标出第 5 行", "诊断到达后更新提示", role="ext")
reject = diagram.box(540, 414, 408, 82, "拒绝保存 980 元", "已保存的 600 元保留", role="bad")
diagram.edge(draft, worker, src="B", dst="T")
diagram.edge(draft, validate, src="B", dst="T")
diagram.edge(worker, markers, src="B", dst="T")
diagram.edge(validate, reject, src="B", dst="T")
diagram.save(str(output.with_suffix(".drawio")))
diagram.export(str(output.with_suffix(".drawio")), str(output.with_suffix(".png")), scale=diagram.scale_for(4100))
