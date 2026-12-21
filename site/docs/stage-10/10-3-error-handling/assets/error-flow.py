#!/usr/bin/env python3
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, "/Users/huanghe/.agents/skills/diagram-kit/scripts")
from drawio_kit import Diagram

MIN_SIDE = int(os.environ.get("DIAGRAM_MIN_SIDE", 4000))

d = Diagram("错误处理流程", "底层原因通过包装保留语义，调用方再选择重试、降级或返回错误")
cause = d.box(70, 180, 230, 80, "底层错误", "文件、网络或校验失败", role="peach")
wrap = d.box(390, 180, 250, 80, "fmt.Errorf", "%w 保留原因", role="key")
match = d.box(730, 180, 250, 80, "errors.Is / As", "识别错误类型", role="mint")
decision = d.box(1070, 180, 250, 80, "调用方决策", "重试、降级或返回", role="ext")
d.edge(cause, wrap, "包装", src="R", dst="L")
d.edge(wrap, match, "传播", src="R", dst="L")
d.edge(match, decision, "判断", src="R", dst="L")
y = d.panel(70, 410, 620, "包装规则", ["使用 %w 保留可比较的原因", "补充上下文而不丢失原始错误", "错误文本服务于日志和排查"])
d.panel(760, 410, 560, "调用方规则", ["errors.Is 判断已知哨兵错误", "errors.As 提取结构化错误", "根据语义决定后续动作"], kind="soft", h=y - 410)
d.legend(70, y + 24, [("peach", "原因"), ("key", "包装"), ("mint", "识别"), ("ext", "决策")])
d.footer(70, y + 56, "读图：错误包装负责保留语义，调用方负责把语义转换成业务动作。")
name = os.path.join(HERE, "error-flow")
d.save(name + ".drawio")
d.export(name + ".drawio", name + ".png", scale=d.scale_for(MIN_SIDE))
