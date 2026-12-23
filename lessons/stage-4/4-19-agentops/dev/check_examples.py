"""自检：课文里的每个示例都能跑完，输出和课文贴的一致。不属于判题。

在课程目录运行 uv run python dev/check_examples.py。课文里的输出块在标题中写明来自哪条命令，
例如「运行输出（examples/nested.py）」。节选的行要按顺序出现；标题带「取决于机器」的不比较数字、
编号和时间条的长短。
"""

import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path

from lesson_kit import start_mock_llm

LESSON = Path(__file__).resolve().parents[1]
REPO = LESSON.parents[2]
PAGE = REPO / "site" / "docs" / LESSON.parent.name / LESSON.name / "index.mdx"
BLOCK = re.compile(r'^```text title="运行输出（([^"]*)）"\n(.*?)^```$', re.M | re.S)
# 只被别的示例导入的模块
SKIP = {"examples/pretend.py", "examples/use_solution.py"}

GATE = ["--must-pass", "city-suffix", "sum", "--token-limit", "500"]
# 要带参数的命令。{tmp} 是临时目录，前面的命令写进去，后面的读出来；最后一项是应有的退出码
COMMANDS: dict[str, tuple[list[str], int]] = {
    "examples/one_run.py": (["{tmp}/traces.jsonl"], 0),
    "examples/feedback.py": (["{tmp}"], 0),
    "solution/view.py": (["{tmp}/traces.jsonl"], 0),
    "solution/ops.py report-prompt-v2.json": (["{tmp}/report-prompt-v2.json", *GATE], 1),
    "solution/ops.py report-prompt-v3.json": (["{tmp}/report-prompt-v3.json", *GATE], 0),
}


def run(script: str, args: list[str], code: int, base_url: str) -> str:
    names = ("http_proxy", "https_proxy", "all_proxy", "LLM_API_KEY", "LLM_MODEL", "LESSON_TARGET")
    env = {key: value for key, value in os.environ.items() if key.lower() not in names}
    for name in names:
        env.pop(name, None)
    env |= {"LLM_BASE_URL": base_url, "LESSON_MOCK_LLM": "1", "PYTHONIOENCODING": "utf-8"}
    done = subprocess.run(
        [sys.executable, script, *args],
        cwd=LESSON,
        env=env,
        capture_output=True,
        encoding="utf-8",
        timeout=60,
    )
    if done.returncode != code:
        raise SystemExit(
            f"{script} 退出码 {done.returncode}，应为 {code}\n{done.stdout}{done.stderr}"
        )
    return done.stdout


def run_all() -> dict[str, str]:
    """跑一遍全部命令。键是命令在课文里的写法，值是输出。"""
    names = sorted(f"examples/{path.name}" for path in (LESSON / "examples").glob("*.py"))
    commands = {name: ([], 0) for name in ["demo.py", *names] if name not in SKIP} | COMMANDS
    with tempfile.TemporaryDirectory() as folder, start_mock_llm() as mock:
        return {
            title: run(
                title.split()[0], [a.replace("{tmp}", folder) for a in args], code, mock.base_url
            )
            for title, (args, code) in commands.items()
        }


def loosen(text: str) -> str:
    text = re.sub(r"\b[0-9a-f]{8,32}\b", "编号", text)
    return re.sub(r"[ █]+", " ", re.sub(r"\d+(\.\d+)?", "0", text))


def difference(shown: str, printed: str, title: str) -> str | None:
    if "取决于机器" in title:
        shown, printed = loosen(shown), loosen(printed)
    expected = [line.rstrip() for line in shown.splitlines() if line.strip()]
    actual = [line.rstrip() for line in printed.splitlines() if line.strip()]
    if "节选" not in title:
        if expected == actual:
            return None
        pairs = zip([*expected, "（没有了）"], [*actual, "（没有了）"], strict=False)
        return next((f"课文：{left}\n实际：{right}" for left, right in pairs if left != right), "")
    rest = iter(actual)
    missing = next((line for line in expected if line not in rest), None)
    return None if missing is None else f"课文：{missing}\n实际输出里按顺序找不到这一行"


def main() -> None:
    page = PAGE.read_text(encoding="utf-8")
    outputs = run_all()
    problems: list[str] = []
    checked = 0
    for title, shown in BLOCK.findall(page):
        command = next((name for name in outputs if name in title), None)
        if command is None:
            problems.append(f"输出块「{title}」没有写明来自哪条命令")
        elif problem := difference(shown, outputs[command], title):
            problems.append(f"{command} 的输出和课文不一致\n{problem}")
        checked += 1
    if untitled := page.count('```text title="运行输出"'):
        problems.append(f"有 {untitled} 个输出块的标题没有写来自哪条命令")
    for name in outputs:
        if Path(name.split()[0]).name not in page and Path(name).stem not in page:
            problems.append(f"{name} 没有在课文里出现")
    if problems:
        raise SystemExit("\n\n".join(problems))
    print(f"{len(outputs)} 个示例都跑完了，{checked} 段输出和课文一致。")


if __name__ == "__main__":
    main()
