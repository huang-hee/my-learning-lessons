# /// script
# requires-python = ">=3.12"
# dependencies = ["sentence-transformers==6.3.0"]
# ///
"""用真实的重排模型重算 data/rerank-scores.json。判题和演示都不需要运行它。

    uv run --script dev/score_pairs.py           核对，并测一道题重排 10、20、46 条各用多久
    uv run --script dev/score_pairs.py --write   改了 4.12 的语料或题目之后，重写文件

第一次运行会下载 PyTorch 等依赖和约 1.1 GB 的模型。
"""

import argparse
import hashlib
import json
import sys
import textwrap
from collections.abc import Sequence
from pathlib import Path
from statistics import median
from time import perf_counter

from sentence_transformers import CrossEncoder

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from corpus import DOCUMENTS, QUESTIONS, SCORES  # noqa: E402

# region model
MODEL = "BAAI/bge-reranker-base"
REVISION = "2cfc18c9415c912f9d8155881c133215df768a70"


def score(model: CrossEncoder, pairs: Sequence[tuple[str, str]]) -> list[float]:
    """每一对是（问题，片段），返回 0 到 1 之间的分数。"""
    return [float(value) for value in model.predict(list(pairs), batch_size=16)]


# endregion model


def digest() -> str:
    texts = {question.id: question.text for question in QUESTIONS.values()} | DOCUMENTS
    content = json.dumps(texts, ensure_ascii=False, sort_keys=True)
    return hashlib.sha256(content.encode()).hexdigest()


def wrap_numbers(row: list[float]) -> str:
    """每行不超过 100 个字符，和仓库里 JSON 的排版一致。"""
    text = ", ".join(f"{value:.6f}".rstrip("0").rstrip(".") for value in row)
    return textwrap.fill(text, 100, initial_indent=" " * 6, subsequent_indent=" " * 6)


def show_time(model: CrossEncoder) -> None:
    texts = list(DOCUMENTS.values())
    for depth in (10, 20, len(texts)):
        times = []
        for question in list(QUESTIONS.values())[:10]:
            started = perf_counter()
            score(model, [(question.text, text) for text in texts[:depth]])
            times.append((perf_counter() - started) * 1000)
        print(f"重排 {depth} 条：一道题的中位数 {median(times):.0f} ms")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--write", action="store_true", help="重写 data/rerank-scores.json")
    write = parser.parse_args().write

    # 在 CPU 上算，换机器时结果更接近
    model = CrossEncoder(MODEL, revision=REVISION, device="cpu")
    scores = {
        question.id: score(model, [(question.text, text) for text in DOCUMENTS.values()])
        for question in QUESTIONS.values()
    }
    if write:
        head = {
            "model": MODEL,
            "revision": REVISION,
            "pair": "问题原文，章名 + 换行 + 正文",
            "score": "sigmoid 之后的分数，0 到 1，保留 6 位小数",
            "inputs_sha256": digest(),
            "chunks": list(DOCUMENTS),
        }
        rows = ",\n".join(
            f'    "{key}": [\n{wrap_numbers(row)}\n    ]' for key, row in scores.items()
        )
        body = json.dumps(head, ensure_ascii=False, indent=2).removesuffix("\n}")
        SCORES.write_text(f'{body},\n  "scores": {{\n{rows}\n  }}\n}}\n', encoding="utf-8")
        print("已写入 data/rerank-scores.json")
        return

    saved = json.loads(SCORES.read_text(encoding="utf-8"))
    if saved["inputs_sha256"] != digest() or saved["chunks"] != list(DOCUMENTS):
        raise SystemExit("片段或题目改过，运行 dev/score_pairs.py --write 重算")
    worst = max(
        abs(new - old)
        for key, row in scores.items()
        for new, old in zip(row, saved["scores"][key], strict=True)
    )
    print(f"{len(scores)} 道题 × {len(DOCUMENTS)} 条，和文件里的分数最多相差 {worst:.6f}")
    if worst > 0.01:
        raise SystemExit("差得太多：检查模型版本")
    show_time(model)


if __name__ == "__main__":
    main()
