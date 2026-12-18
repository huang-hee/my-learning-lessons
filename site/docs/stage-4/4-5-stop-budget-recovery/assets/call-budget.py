"""调度器的检查、调用和记账。依赖 diagram-kit 与 draw.io CLI。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(title_size=24, subtitle_size=16, node_size=20, sub_size=16, edge_label_size=16)

d = Diagram("每一次尝试都要先检查限额", "重试回到同一个入口，重新检查次数、金额与时间", scheme="macaron")
check = d.box(112, 120, 264, 75, "检查预算", "次数、预留金额、剩余时间", role="lav")
call = d.box(112, 244, 264, 75, "发起一次调用", "直接等待异步调用器", role="mint")
ledger = d.box(112, 367, 264, 75, "记账", "记录结果与上报用量", role="lav")
control = d.box(112, 490, 264, 75, "选择下一步", "继续、重试或结束", role="mint")
stop = d.box(435, 120, 168, 75, "拒绝发起", "返回停止原因", role="peach")
end = d.box(435, 490, 168, 75, "结束运行", "保留已有账本", role="peach")

d.edge(check, stop, "不够", src="R", dst="L")
d.edge(check, call, "够", src="B", dst="T")
d.edge(call, ledger, src="B", dst="T")
d.edge(ledger, control, src="B", dst="T")
d.edge(control, end, "停止", src="R", dst="L")
d.edge(control, check, src="L", dst="L", points=[(54, 527.5), (54, 157.5)])
d.text(44, 316, 62, 55, "继续\n重试", size=16, align="center")
d.text(114, 590, 470, 48, "缺报时保留预留金额。外部取消清理后继续向上抛出。", size=16)

name = Path(__file__).with_suffix("")
d.save(str(name.with_suffix(".drawio")))
d.export(str(name.with_suffix(".drawio")), str(name.with_suffix(".png")), scale=d.scale_for(4000))
