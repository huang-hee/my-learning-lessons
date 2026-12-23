#!/usr/bin/env python3
import os
import sys
from pathlib import Path

kit_dir = Path(os.environ.get("DIAGRAM_KIT_DIR", Path.home() / ".agents/skills/diagram-kit"))
sys.path.insert(0, str(kit_dir / "scripts"))
from drawio_kit import Diagram


def main():
    diagram = Diagram(
        "从幂等任务请求到事件与错误",
        "幂等记录识别重复请求，事件和错误用 requestId 关联请求链路。",
        scheme="macaron",
    )
    diagram.band(40, 110, 990, 100, "请求", "幂等入参", label_w=130)
    diagram.band(40, 235, 990, 100, "请求处理", "查找幂等记录", label_w=130)
    diagram.band(40, 395, 990, 130, "输出契约", "事件或错误", label_w=130)

    request = diagram.box(
        430, 125, 340, 70, "幂等请求",
        "tenantId · subjectId · idempotencyKey · requestHash", role="peach",
    )
    identity = diagram.box(
        430, 250, 340, 70, "按复合键查找幂等记录",
        "(tenantId, subjectId, idempotencyKey)", role="lav",
    )
    event = diagram.box(
        205, 415, 335, 90, "事件信封",
        "version = 1 · eventType · eventId\nseq · runId · requestId · tenantId\noccurredAt · data", role="mint",
    )
    error = diagram.box(
        660, 415, 335, 90, "错误信封",
        "error.code · error.message\nerror.requestId · error.retryable\nerror.details（可选）", role="bad",
    )
    diagram.edge(request, identity, src="B", dst="T")
    diagram.edge(
        identity, event, "产生运行事件", src="BL", dst="T",
        points=[(515, 365), (372.5, 365)],
    )
    diagram.edge(
        identity, error, "请求处理失败", src="BR", dst="T",
        points=[(685, 365), (827.5, 365)],
    )

    diagram.panel(40, 545, 320, "命中已有幂等记录后", [
        "requestHash 相同，复用原结果。",
        "requestHash 不同，返回 409。",
        "error.code 为 idempotency_conflict。",
    ], h=110)
    diagram.panel(375, 545, 320, "如何关联事件", [
        "eventId 标识事件，runId 标识运行。",
        "requestId 关联触发请求。",
        "同一 runId 内，seq 从 1 连续递增。",
    ], kind="soft", h=110)
    diagram.panel(710, 545, 320, "何时重试", [
        "error.retryable 为 true 时，按约定重试。",
        "由同一用户重试，沿用原幂等键和内容。",
    ], kind="soft", h=110)
    diagram.footer(40, 667, "遇到断线，可用同一运行中已收到的 seq 作为补发游标。")

    source = Path(__file__).with_suffix(".drawio")
    diagram.save(str(source))
    diagram.export(str(source), str(source.with_suffix(".png")), scale=diagram.scale_for(4000))


if __name__ == "__main__":
    main()
