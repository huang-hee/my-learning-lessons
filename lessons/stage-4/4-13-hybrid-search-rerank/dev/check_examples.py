"""自检：重排分数和语料对得上，课文里的示例都能跑完，输出和课文贴的一致。不属于判题。

在课程目录运行 uv run python dev/check_examples.py。课文里的输出块在标题中写明来自哪个脚本，
例如「运行输出（examples/metrics.py）」。节选的行要按顺序出现；标题带「取决于机器」的不比较数字。
要连接 pgvector 的脚本只在设了 PGVECTOR_URL 时运行，要加载模型的 dev/score_pairs.py 不运行。
"""

import hashlib
import json
import os
import re
import subprocess
import sys
from pathlib import Path

LESSON = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(LESSON))
from corpus import DOCUMENTS, QUESTIONS, SCORES  # noqa: E402

PAGE = LESSON.parents[2] / "site" / "docs" / LESSON.parent.name / LESSON.name / "index.mdx"
BLOCK = re.compile(r'^```text title="运行输出（([^"]*)）"\n(.*?)^```$', re.M | re.S)
NEEDS_PGVECTOR = ("examples/hybrid_sql.py",)
# 只被别的示例导入的模块
SKIP = ("examples/use_lesson.py",)
NEEDS_MODEL = "dev/score_pairs.py"


def run(script: str, *args: str) -> str:
    folder = LESSON / "solution" if script == "demo.py" else LESSON
    done = subprocess.run(
        [sys.executable, str(LESSON / script), *args],
        cwd=folder,
        env={**os.environ, "PYTHONIOENCODING": "utf-8"},
        capture_output=True,
        encoding="utf-8",
        timeout=100,
    )
    if done.returncode != 0:
        raise SystemExit(f"{script} 退出码 {done.returncode}\n{done.stdout}{done.stderr}")
    return done.stdout


def lines(text: str, loose: bool) -> list[str]:
    if loose:
        text = re.sub(r"\d+(\.\d+)?", "0", text)
    return [" ".join(line.split()) for line in text.splitlines() if line.strip()]


def missing_line(title: str, shown: str, printed: str) -> str | None:
    loose = "取决于机器" in title
    expected, actual = lines(shown, loose), lines(printed, loose)
    if "节选" not in title and len(expected) != len(actual):
        return f"课文有 {len(expected)} 行，实际输出 {len(actual)} 行"
    rest = iter(actual)
    return next((line for line in expected if line not in rest), None)


def check_scores() -> None:
    texts = {question.id: question.text for question in QUESTIONS.values()} | DOCUMENTS
    content = json.dumps(texts, ensure_ascii=False, sort_keys=True)
    saved = json.loads(SCORES.read_text(encoding="utf-8"))
    if saved["inputs_sha256"] != hashlib.sha256(content.encode()).hexdigest():
        raise SystemExit("4.12 的片段或题目改过，运行 uv run --script dev/score_pairs.py --write")


def main() -> None:
    check_scores()
    page = PAGE.read_text(encoding="utf-8")
    names = ["demo.py", *sorted(f"examples/{path.name}" for path in LESSON.glob("examples/*.py"))]
    ready = bool(os.environ.get("PGVECTOR_URL"))
    outputs = {
        name: run(name)
        for name in names
        if name not in SKIP and (ready or name not in NEEDS_PGVECTOR)
    }
    problems = [f"{name} 没有在课文里出现" for name in names if Path(name).name not in page]
    checked = 0
    for title, shown in BLOCK.findall(page):
        name = next((name for name in names if name in title), None)
        if NEEDS_MODEL in title:
            continue
        if name is None:
            problems.append(f"输出块「{title}」没有写明来自哪个脚本")
        elif name in outputs:
            checked += 1
            if line := missing_line(title, shown, outputs[name]):
                problems.append(f"{name} 的输出和课文不一致：{line}")
    if '```text title="运行输出"' in page:
        problems.append("有输出块的标题没有写来自哪个脚本")
    if problems:
        raise SystemExit("\n".join(problems))
    skipped = "" if ready else "，没有 pgvector，跳过 SQL 示例"
    print(f"{len(outputs)} 个示例都跑完了，{checked} 段输出和课文一致{skipped}。")


if __name__ == "__main__":
    main()
