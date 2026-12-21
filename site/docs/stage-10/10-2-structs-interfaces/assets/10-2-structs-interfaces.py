#!/usr/bin/env python3
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, "/Users/huanghe/.agents/skills/diagram-kit/scripts")
from drawio_kit import Diagram

MIN_SIDE = int(os.environ.get("DIAGRAM_MIN_SIDE", 4000))

d = Diagram("Store 接口与组合", "调用方依赖小接口，具体实现可以替换并继续组合已有 Store")
caller = d.box(80, 170, 230, 80, "业务调用方", "只依赖 Store", role="peach")
store = d.box(410, 170, 230, 80, "Store 接口", "Put / Get", role="key")
memory = d.box(760, 80, 250, 80, "MemoryStore", "内存中的具体实现", role="mint")
audit = d.box(760, 260, 250, 80, "AuditStore", "记录事件后转发", role="ext")
inner = d.box(1110, 260, 220, 80, "底层 Store", "组合已有实现", role="mint")
d.edge(caller, store, "调用", src="R", dst="L")
d.edge(store, memory, "实现", src="R", dst="L")
d.edge(store, audit, "实现", src="R", dst="L")
d.edge(audit, inner, "组合", src="R", dst="L")
y = d.panel(80, 450, 600, "接口边界", ["调用方只知道 Put 和 Get", "实现可以替换而不改调用方", "接口越小越容易测试和组合"])
d.panel(760, 450, 570, "组合边界", ["MemoryStore 保存数据", "AuditStore 先记录事件", "AuditStore 把读写交给底层 Store"], kind="soft", h=y - 450)
d.legend(80, y + 24, [("peach", "调用方"), ("key", "接口"), ("mint", "实现"), ("ext", "装饰实现")])
d.footer(80, y + 56, "读图：接口描述调用方需要的能力，组合实现负责附加行为并复用底层实现。")
name = os.path.join(HERE, "10-2-structs-interfaces")
d.save(name + ".drawio")
d.export(name + ".drawio", name + ".png", scale=d.scale_for(MIN_SIDE))
