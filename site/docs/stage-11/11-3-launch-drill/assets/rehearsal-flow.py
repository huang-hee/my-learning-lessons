#!/usr/bin/env python3
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, "/Users/huanghe/.agents/skills/diagram-kit/scripts")
from drawio_kit import Diagram

MIN_SIDE = int(os.environ.get("DIAGRAM_MIN_SIDE", 4000))

d = Diagram("上线演练证据链", "演练按计划追加发布、监控、故障和回滚证据，最后完成审计")
planned = d.box(60, 170, 180, 80, "计划", "演练身份与当前版本", role="peach")
published = d.box(300, 170, 180, 80, "发布", "命令与时间", role="key")
monitored = d.box(540, 170, 180, 80, "监控", "指标证据", role="mint")
fault = d.box(780, 170, 180, 80, "故障", "组件与原因", role="ext")
rollback = d.box(1020, 170, 180, 80, "回滚", "目标版本", role="soft")
complete = d.box(1260, 170, 180, 80, "完成", "审计通过", role="key")
d.edge(planned, published, "计划证据", src="R", dst="L")
d.edge(published, monitored, "发布证据", src="R", dst="L")
d.edge(monitored, fault, "监控发现", src="R", dst="L")
d.edge(fault, rollback, "故障处置", src="R", dst="L")
d.edge(rollback, complete, "回滚完成", src="R", dst="L")
y = d.panel(60, 390, 650, "证据顺序", ["先记录版本和演练身份", "每一步追加命令、时间或指标", "故障记录要包含组件和原因"])
d.panel(780, 390, 660, "审计边界", ["回滚目标必须明确", "回滚完成前不能标记完成", "最终报告引用完整证据链"], kind="soft", h=y - 390)
d.legend(60, y + 24, [("peach", "计划"), ("key", "发布"), ("mint", "监控"), ("ext", "故障")])
d.footer(60, y + 56, "读图：只有回滚完成并留下证据，演练才具备可审计的完成状态。")
name = os.path.join(HERE, "rehearsal-flow")
d.save(name + ".drawio")
d.export(name + ".drawio", name + ".png", scale=d.scale_for(MIN_SIDE))
