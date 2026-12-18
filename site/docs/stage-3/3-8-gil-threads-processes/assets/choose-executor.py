"""根据等待比例和计算成本决定是否使用线程池或进程池。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=19, sub_size=15, edge_label_size=16)
name = Path(__file__).with_suffix("")
d = Diagram(
    "按任务瓶颈选执行方式",
    "先量代表性任务，计算成本要把启动和数据复制也算进去",
    scheme="macaron",
)

start = d.box(55, 118, 350, 64, "测量单任务耗时", "区分等待和计算", role="key")
io = d.box(55, 232, 350, 102, "主要在等 I/O？", role="lav", shape="diamond")
cpu = d.box(55, 398, 350, 102, "纯 Python 计算且耗时？", role="lav", shape="diamond")
thread = d.box(510, 248, 292, 70, "线程池", "同步 I/O 函数可直接用", role="mint")
process = d.box(510, 414, 292, 70, "试用进程池", "测算任务收益能否覆盖开销", role="mint")
serial = d.box(55, 570, 350, 70, "先保留串行", "计算很短或尚未量出瓶颈", role="ext")

d.edge(start, io, src="B", dst="T")
d.edge(io, thread, "是", src="R", dst="L")
d.edge(io, cpu, "否", src="B", dst="T")
d.edge(cpu, process, "是", src="R", dst="L")
d.edge(cpu, serial, "否", src="B", dst="T")
d.panel(510, 548, 292, "计算库的例外", ["底层实现会释放 GIL 时，也测一遍线程池。"])
d.legend(55, 670, [("key", "起点"), ("lav", "判断"), ("mint", "并发方案"), ("ext", "串行")])
d.footer(55, 714, "读图：I/O 等待和纯 Python 计算沿不同分支选择。")

d.save(str(name.with_suffix(".drawio")))
d.export(str(name.with_suffix(".drawio")), str(name.with_suffix(".png")), scale=d.scale_for(4000))
