"""把 data/docs 下的制度按章节切成片段，写成 data/chunks.json。改了制度原文之后运行。

    uv run python dev/build_chunks.py           重新生成
    uv run python dev/build_chunks.py --check   只核对，不写文件

一章一个片段。start、end 是正文在原文件里的位置，按 Unicode 码点数，和 4.11 的坐标相同。
"""

import argparse
import hashlib
import json
import re
from pathlib import Path

DATA = Path(__file__).resolve().parents[1] / "data"
HEADING = re.compile(r"^## (.+)$", re.M)


def split(path: Path) -> list[dict[str, object]]:
    kb_id = path.parent.name
    name, version = path.stem.rsplit("-", 1)
    doc_id = f"{kb_id}/{name}"
    text = path.read_text(encoding="utf-8")
    title = text.splitlines()[0].removeprefix("# ")
    headings = list(HEADING.finditer(text))
    chunks: list[dict[str, object]] = []
    for index, heading in enumerate(headings):
        start = heading.end() + 1
        stop = headings[index + 1].start() if index + 1 < len(headings) else len(text)
        end = start + len(text[start:stop].rstrip())
        section = heading[1]
        chunks.append(
            {
                "id": f"{doc_id}@{version}#{section}",
                "kb_id": kb_id,
                "doc_id": doc_id,
                "version": version,
                "title": title,
                "section": section,
                "start": start,
                "end": end,
                "text": text[start:end],
            }
        )
    return chunks


def build() -> str:
    chunks = [chunk for path in sorted(DATA.glob("docs/*/*.md")) for chunk in split(path)]
    newest: dict[object, object] = {}
    for chunk in chunks:
        # 版本都是一位数，按文件名排序后最后出现的就是最新版
        newest[chunk["doc_id"]] = chunk["version"]
    for chunk in chunks:
        chunk["live"] = chunk["version"] == newest[chunk["doc_id"]]
    return json.dumps(chunks, ensure_ascii=False, indent=2) + "\n"


def inputs_digest(texts: dict[str, str]) -> str:
    """算向量用的全部文字的摘要，存进 embeddings.json，原文改了能发现。"""
    content = json.dumps(texts, ensure_ascii=False, sort_keys=True)
    return hashlib.sha256(content.encode()).hexdigest()


def check_embeddings(chunks: str) -> None:
    saved = json.loads((DATA / "embeddings.json").read_text(encoding="utf-8"))
    questions = json.loads((DATA / "questions.json").read_text(encoding="utf-8"))
    texts = {row["id"]: f"{row['section']}\n{row['text']}" for row in json.loads(chunks)}
    texts |= {row["id"]: row["text"] for row in questions}
    if saved["inputs_sha256"] != inputs_digest(texts):
        raise SystemExit("片段或问题改过，运行 uv run --script dev/embed.py --write 重算向量")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true", help="只核对，不写文件")
    target = DATA / "chunks.json"
    content = build()
    if parser.parse_args().check:
        if target.read_text(encoding="utf-8") != content:
            raise SystemExit("data/chunks.json 和制度原文对不上，运行 dev/build_chunks.py 重新生成")
        check_embeddings(content)
        print("片段、向量和制度原文一致")
        return
    target.write_text(content, encoding="utf-8")
    print(f"写入 {content.count('"id"')} 个片段")


if __name__ == "__main__":
    main()
