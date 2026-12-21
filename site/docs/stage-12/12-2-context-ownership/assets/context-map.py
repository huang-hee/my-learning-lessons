#!/usr/bin/env python3
import os
import sys
from pathlib import Path

kit_dir = Path(os.environ.get("DIAGRAM_KIT_DIR", Path.home() / ".agents/skills/diagram-kit"))
sys.path.insert(0, str(kit_dir / "scripts"))
from drawio_kit import Diagram


def main():
    diagram = Diagram(
        "六个上下文的数据归属",
        "请求从 Edge 进入 BFF，再按契约到达各领域；每张卡片标明可写范围。",
        scheme="macaron",
    )
    diagram.band(40, 110, 1050, 100, "接入层", "外部请求", label_w=125)
    diagram.band(40, 225, 1050, 100, "协调层", "工作台事实", label_w=125)
    diagram.band(40, 395, 1050, 110, "领域上下文", "独立写入", label_w=125)

    client = diagram.box(215, 130, 220, 60, "外部客户端", "向工作台发起请求", role="ext")
    edge = diagram.box(480, 125, 300, 70, "Rust Edge", "短期票据 · 策略缓存（policy_cache）", role="lav")
    bff = diagram.box(
        480, 240, 300, 70, "Node BFF",
        "工作区 · 会话 · 消息\n运行 · 事件 · 审批 · 审计", role="key",
    )
    diagram.edge(client, edge, src="R", dst="L")
    diagram.edge(edge, bff, src="B", dst="T")

    domains = [
        (185, "Python 知识服务", "文档 · 集合 · 分块\n检索索引 · 引用", 0.1, 348),
        (410, "Go 任务执行器", "执行 · 执行尝试\nworker lease · 执行日志", 0.35, 373),
        (635, "Java 企业连接器", "连接器 · 外部资源映射\n同步游标 · 投递重试", 0.65, 373),
        (860, "Rust 桌面端", "设备 · 本地缓存\n离线队列", 0.9, 348),
    ]
    for x, title, writes, port, turn_y in domains:
        owner = diagram.box(x, 410, 210, 80, title, writes, role="lav")
        diagram.edge(
            bff, owner, src=(port, 1), dst="T",
            points=[(480 + 300 * port, turn_y), (x + 105, turn_y)],
        )

    end = diagram.panel(
        40, 525, 1050, "跨边界协作", ["知识服务通过 API 或事件交回检索结果，再由 BFF 写入运行记录。"]
    )
    diagram.legend(40, end + 12, [("ext", "外部客户端"), ("lav", "上下文"), ("key", "工作台协调"), ("edge", "协作方向")])

    source = Path(__file__).with_suffix(".drawio")
    diagram.save(str(source))
    diagram.export(str(source), str(source.with_suffix(".png")), scale=diagram.scale_for(4000))


if __name__ == "__main__":
    main()
