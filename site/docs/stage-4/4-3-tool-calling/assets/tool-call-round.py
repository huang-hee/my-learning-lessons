"""用 diagram-kit 导出本课的单轮工具调用时序图。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(title_size=22, subtitle_size=13, node_size=17, sub_size=13)
name = Path(__file__).resolve().with_suffix("")
diagram = Diagram("一轮工具调用", "自上而下读。工具由应用执行，结果用原调用 ID 关联。", scheme="macaron")
seq = diagram.seq(
    [
        ("model", "本地模拟模型", "产生调用请求", "lav"),
        ("app", "Python 应用", "解析并安排执行", "peach"),
        ("tools", "本地工具", "查表和整数运算", "mint"),
    ],
    x0=40,
    y0=112,
    gap=194,
    head_w=146,
)
seq.msg("app", "model", "发送 messages 和 tools", number=False)
seq.msg("model", "app", "返回 assistant 消息\n内含两个调用及其 ID", kind="ret", number=False)
seq.msg("app", "tools", "校验并执行 get_weather", number=False)
seq.msg("tools", "app", "返回上海 22℃、多云", kind="ret", number=False)
seq.msg("app", "tools", "校验并执行 calculate_bill", number=False)
seq.msg("tools", "app", "返回人民币 0.30 元", kind="ret", number=False)
seq.note("model", "tools", "本轮结束前保存原 assistant 消息，再按各自 ID 附上两条 tool 消息。")
bottom = seq.finish()
diagram.legend(40, bottom + 16, [("edge", "发送请求或执行工具"), ("edge-dashed", "返回调用或结果")])
diagram.footer(40, bottom + 44, "这批工具结果已准备好，留给下一次模型请求。")
drawio_path = str(name.with_suffix(".drawio"))
diagram.save(drawio_path)
diagram.export(drawio_path, str(name.with_suffix(".png")), scale=diagram.scale_for(4000))
