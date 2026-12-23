"""配图：工作台的宽屏和窄屏草图，每一块标出数据从哪里来。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lesson_style import LessonDiagram, export  # noqa: E402

NAME = os.path.splitext(os.path.abspath(__file__))[0]

d = LessonDiagram("工作台草图：每一块都写明数据从哪来", "宽屏三栏并排，窄屏一次看一栏，编辑中的内容不丢", scheme="macaron")
t = d.t


def screen(x, y, w, h, label):
    d.group(x, y, w, h, fill=t.bg, stroke=t.border, dashed=False)
    d.text(x + 16, y + 8, w - 32, 26, label, size=16, bold=True)


# 宽屏
screen(40, 110, 1000, 470, "宽屏")
d.box(60, 150, 960, 50, "差旅核对　·　连接正常　·　等你确认 1 项", "连接状态来自 gateway，待确认数量来自事件", role="soft", size=16)
d.group(60, 215, 300, 345, "对话", fill=t.soft, label_size=16)
d.box(75, 250, 270, 58, "历史消息", "先取最近 50 条，往上翻再取", role="mint")
d.box(75, 318, 270, 58, "正在生成的回答", "由运行事件算出来", role="lav")
d.box(75, 386, 270, 92, "确认卡：提交报销 650 元", "由事件算出来；同意、拒绝\n按钮等服务端的结论", role="peach")
d.box(75, 488, 270, 58, "输入框", "只在本机，按账号存", role="white")
d.group(375, 215, 330, 345, "待审核的草稿", fill=t.soft, label_size=16)
d.box(390, 250, 300, 58, "基于第 8 版 · 有未保存的改动", "版本号来自草稿接口", role="soft")
d.box(390, 318, 300, 160, "编辑区", "本机的改动 + 编辑起点\n每次按键先写本机，再攒着保存", role="apricot")
d.box(390, 488, 300, 58, "保存 / 采用选中的回答", "采用要点一下才会写进草稿", role="white")
d.group(720, 215, 300, 345, "出处", fill=t.soft, label_size=16)
d.box(735, 250, 270, 58, "差旅制度 第 2 版", "库、文档、版本组成查询键", role="soft")
d.box(735, 318, 270, 160, "制度原文，高亮这一段", "每次打开都由服务端\n重新检查权限", role="mint")
d.box(735, 488, 270, 58, "没有权限、版本已删除", "两种情况显示同一句话", role="white")

# 窄屏
screen(40, 605, 1000, 275, "窄屏：同样三块，用标签切换")
for i, (tab, title, sub, role) in enumerate([
    ("对话 ●", "停在刚才看的那条消息", "滚动位置记在内存", "lav"),
    ("草稿", "光标还在原来的位置", "切走时不卸载编辑器", "apricot"),
    ("出处", "回到刚才打开的那一段", "打开的引用记在地址栏", "mint"),
]):
    x = 60 + i * 325
    d.box(x, 645, 310, 44, f"标签：{tab}", role="key" if i == 1 else "soft", size=16)
    d.box(x, 700, 310, 120, title, sub, role=role)
d.text(60, 835, 960, 44, "图中正在看「草稿」。对话里有要确认的操作时，不自动切走，只在标签上加「●」。", size=15, color=t.muted)

d.legend(40, 900, [("mint", "服务端查来的"), ("lav", "由事件算出来"), ("apricot", "本机正在编辑"), ("peach", "要人确认")])
export(d, NAME)
