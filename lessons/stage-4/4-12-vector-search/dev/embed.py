# /// script
# requires-python = ">=3.12"
# dependencies = ["sentence-transformers==6.3.0"]
# ///
"""用真实的嵌入模型重算 data/embeddings.json。判题和演示都不需要运行它。

    uv run --script dev/embed.py           核对：重算一遍，和文件里的向量比较
    uv run --script dev/embed.py --write   改了 data/docs 或 questions.json 之后，重写文件

第一次运行会下载 PyTorch 等依赖和约 95 MB 的模型。
"""

import argparse
import base64
import json
import sys
from array import array
from pathlib import Path

from sentence_transformers import SentenceTransformer

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from build_chunks import inputs_digest  # noqa: E402

from kb import DATA, load_chunks, load_questions, load_vectors  # noqa: E402

# region model
MODEL = "BAAI/bge-small-zh-v1.5"
REVISION = "7999e1d3359715c523056ef9478215996d62a620"
QUERY_PREFIX = "为这个句子生成表示以用于检索相关文章："


def embed(model: SentenceTransformer, texts: dict[str, str]) -> dict[str, list[float]]:
    rows = model.encode(list(texts.values()), batch_size=32, normalize_embeddings=True)
    return {key: row.tolist() for key, row in zip(texts, rows, strict=True)}


# endregion model


def encode_vector(vector: list[float]) -> str:
    numbers = array("f", vector)
    if sys.byteorder == "big":
        numbers.byteswap()
    return base64.b64encode(numbers.tobytes()).decode("ascii")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--write", action="store_true", help="重写 data/embeddings.json")
    write = parser.parse_args().write

    # 在 CPU 上算，换机器时结果更接近
    model = SentenceTransformer(MODEL, revision=REVISION, device="cpu")
    questions = {question.id: question.text for question in load_questions()}
    groups = {
        "chunks": embed(model, {chunk.id: chunk.search_text for chunk in load_chunks()}),
        "questions": embed(model, {key: QUERY_PREFIX + text for key, text in questions.items()}),
        "questions_plain": embed(model, questions),
    }
    if write:
        content: dict[str, object] = {
            "model": MODEL,
            "revision": REVISION,
            "dimensions": len(next(iter(groups["chunks"].values()))),
            "query_prefix": QUERY_PREFIX,
            "chunk_input": "章名 + 换行 + 正文",
            "normalized": True,
            "encoding": "base64，32 位浮点数，低位字节在前",
            "inputs_sha256": inputs_digest(
                {chunk.id: chunk.search_text for chunk in load_chunks()} | questions
            ),
        }
        for group, vectors in groups.items():
            content[group] = {key: encode_vector(vector) for key, vector in vectors.items()}
        text = json.dumps(content, ensure_ascii=False, indent=2) + "\n"
        (DATA / "embeddings.json").write_text(text, encoding="utf-8")
        print("已写入 data/embeddings.json")
        return

    for group, vectors in groups.items():
        saved = load_vectors(group)
        if saved.keys() != vectors.keys():
            raise SystemExit(f"{group} 的条目对不上，运行 dev/embed.py --write 重算")
        worst = min(
            sum(a * b for a, b in zip(vectors[key], saved[key], strict=True)) for key in vectors
        )
        print(f"{group}：{len(vectors)} 条，和文件里的向量相比，余弦相似度最低 {worst:.6f}")
        if worst < 0.999:
            raise SystemExit("差得太多：检查模型版本，或者原文改过还没有重算")


if __name__ == "__main__":
    main()
