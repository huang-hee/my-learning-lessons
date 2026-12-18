"""差旅核对工作台的界面布局与状态归属。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=22, sub_size=17, edge_label_size=16)
name = Path(__file__).with_suffix("")
d = Diagram("差旅核对工作台", "三个面板订阅各自的状态，个人草稿与已保存版本分别恢复", scheme="macaron")

d.group(40, 110, 900, 250, "浏览器工作台")
d.box(60, 150, 860, 56, "差旅核对 · 会话", "连接状态与审核状态分别显示", role="soft")
columns = [
    (60, "对话", "可续传的助手回复", "事件投影", "runId ＋ 连续游标"),
    (360, "待审核答复", "编辑 · 保存 · 冲突处理", "本地编辑缓冲", "基线 ＋ 输入 ＋ 保存状态"),
    (660, "制度证据", "原文 · 版本 · 人工复核", "证据查询缓存", "知识库 ＋ 文档 ＋ 版本"),
]
d.group(40, 405, 900, 125, "客户端各面板独立订阅")
d.group(40, 590, 900, 125, "服务端事实来源")
server = [
    ("任务服务", "会话历史 · 事件日志"),
    ("草稿服务", "已保存版本 · 条件保存"),
    ("知识库", "鉴权 · 指定版本原文"),
]
for (x, panel, area, state, data), (source, authority) in zip(columns, server, strict=True):
    top = d.box(x, 242, 260, 82, panel, area, role="key" if x == 360 else "mint")
    middle = d.box(x, 443, 260, 68, state, data, role="lav")
    bottom = d.box(x, 628, 260, 68, source, authority, role="ext")
    d.edge(middle, top, "订阅", src="T", dst="B")
    d.edge(bottom, middle, "恢复", src="T", dst="B", dashed=True)

d.sticky(40, 750, 900, 62, "窄屏用「对话 / 答复 / 证据」三个面板切换；对话的滚动位置、答复的未保存编辑独立保留。", role="note", size=17)
d.legend(40, 850, [("mint", "面板"), ("lav", "本地状态"), ("ext", "服务端事实"), ("edge-dashed", "恢复来源")])
d.footer(40, 894, "读图：每列由下往上看。引用点击与采用答复属于显式用户动作。")
d.save(str(name) + ".drawio")
d.export(str(name) + ".drawio", str(name) + ".png", scale=d.scale_for(4200))
