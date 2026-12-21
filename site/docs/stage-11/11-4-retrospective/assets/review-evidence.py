#!/usr/bin/env python3
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, "/Users/huanghe/.agents/skills/diagram-kit/scripts")
from drawio_kit import Diagram

MIN_SIDE = int(os.environ.get("DIAGRAM_MIN_SIDE", 4000))

d = Diagram("复盘证据与行动", "主张连接样本和状态，风险转成带完成条件的动作与下一步")
claim = d.box(70, 180, 200, 80, "主张", "要回答的问题", role="peach")
sample = d.box(370, 80, 220, 80, "样本与来源", "课程产物或运行记录", role="mint")
status = d.box(370, 280, 220, 80, "verified / unverified", "证据状态", role="key")
risk = d.box(700, 80, 200, 80, "风险", "影响与边界", role="ext")
action = d.box(1010, 80, 220, 80, "缓解动作", "完成条件", role="soft")
next_step = d.box(1010, 280, 220, 80, "下一步计划", "负责人和触发条件", role="key")
d.edge(claim, sample, "关联", src="R", dst="L")
d.edge(claim, status, "标记", src="R", dst="L")
d.edge(sample, risk, "发现", src="R", dst="L")
d.edge(risk, action, "转成", src="R", dst="L")
d.edge(action, next_step, "安排", src="B", dst="T")
y = d.panel(70, 470, 620, "证据状态", ["verified 只表示已有可核对证据", "unverified 记录缺口和限制", "样本必须能回到具体来源"])
d.panel(760, 470, 470, "行动闭环", ["风险要对应缓解动作", "动作写清完成条件", "下一步保留负责人和触发条件"], kind="soft", h=y - 470)
d.legend(70, y + 24, [("peach", "主张"), ("mint", "证据"), ("key", "状态"), ("ext", "风险")])
d.footer(70, y + 56, "读图：复盘把事实状态和后续动作分开记录，避免把计划误写成已完成。")
name = os.path.join(HERE, "review-evidence")
d.save(name + ".drawio")
d.export(name + ".drawio", name + ".png", scale=d.scale_for(MIN_SIDE))
