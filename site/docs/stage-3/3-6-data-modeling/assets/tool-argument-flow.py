"""用 diagram-kit 和 draw.io 导出工具参数校验流程。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=19, sub_size=15)

d = Diagram("工具参数怎样进入函数", "以 slow_task 的参数为例", scheme="macaron")
main_x, main_w = 40, 300
error_x, error_w = 445, 275

raw = d.box(main_x, 111, main_w, 60, "模型给出工具名和 JSON", 'slow_task、{"seconds":12}', role="ext")
lookup = d.box(main_x, 215, main_w, 62, "按工具名查表", "选中 SlowTaskArguments", role="lav")
unknown = d.box(error_x, 215, error_w, 62, "返回未知工具", role="bad")
decode = d.box(main_x, 322, main_w, 62, "解析 JSON", "检查顶层是对象", role="lav")
bad_json = d.box(error_x, 322, error_w, 62, "返回 JSON 对象错误", role="bad")
validate = d.box(main_x, 429, main_w, 62, "按参数模型校验", "类型、范围、额外字段", role="key")
bad_fields = d.box(error_x, 429, error_w, 62, "返回各字段的错误", "模型按提示修正参数", role="bad")
ready = d.box(main_x, 535, main_w, 62, "得到已校验的对象", "工具读取 args.seconds", role="mint")

d.edge(raw, lookup, src="B", dst="T")
d.edge(lookup, decode, src="B", dst="T")
d.edge(lookup, unknown, "查无此名", src="R", dst="L")
d.edge(decode, validate, src="B", dst="T")
d.edge(decode, bad_json, "格式不符", src="R", dst="L")
d.edge(validate, ready, "通过", src="B", dst="T")
d.edge(validate, bad_fields, "校验失败", src="R", dst="L")

target = Path(__file__).with_suffix("")
d.save(str(target.with_suffix(".drawio")))
d.export(str(target.with_suffix(".drawio")), str(target.with_suffix(".png")), scale=d.scale_for(4150))
