"""自检：课文里的每个示例都能跑完，输出和课文贴的一致。不属于判题。

在课程目录运行 uv run python judge_checks/check_examples.py。
课文里的输出块在标题中写明来自哪个脚本，例如「运行输出（examples/grow.py）」。节选的行要按顺序出现；标题带「取决于机器」的不比较数字。
"""

import os
import re
import subprocess
import sys
from pathlib import Path

from lesson_kit import start_mock_llm

LESSON = Path(__file__).resolve().parents[1]
REPO = LESSON.parents[2]
PAGE = REPO / "site" / "docs" / LESSON.parent.name / LESSON.name / "index.mdx"
BLOCK = re.compile(r'^```text title="运行输出（([^"]*)）"\n(.*?)^```$', re.M | re.S)
# 只被别的示例导入的模块
SKIP = {"examples/stand_in.py", "examples/use_solution.py"}


def run(script: str, base_url: str = "") -> str:
    names = ("http_proxy", "https_proxy", "all_proxy", "LLM_API_KEY", "LLM_MODEL", "LESSON_TARGET")
    env = {key: value for key, value in os.environ.items() if key.lower() not in names}
    for name in names:
        env.pop(name, None)
    env |= {"LLM_BASE_URL": base_url, "LESSON_MOCK_LLM": "1" if base_url else "0"}
    env["PYTHONIOENCODING"] = "utf-8"
    done = subprocess.run(
        [sys.executable, script],
        cwd=LESSON,
        env=env,
        capture_output=True,
        encoding="utf-8",
        timeout=60,
    )
    if done.returncode != 0:
        raise SystemExit(f"{script} 退出码 {done.returncode}\n{done.stdout}{done.stderr}")
    return done.stdout


def difference(shown: str, printed: str, title: str) -> str | None:
    if "取决于机器" in title:
        shown, printed = (re.sub(r"\d+(\.\d+)?", "0", text) for text in (shown, printed))
    expected = [line for line in shown.splitlines() if line.strip()]
    actual = [line for line in printed.splitlines() if line.strip()]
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
    scripts = sorted(f"examples/{path.name}" for path in (LESSON / "examples").glob("*.py"))
    if (LESSON / "demo.py").exists():
        scripts.insert(0, "demo.py")
    problems: list[str] = []
    checked = 0
    outputs: dict[str, str] = {}
    for name in scripts:
        if name == "demo.py":  # 只有它自己不起模拟服务。跑完就停，不和后面的示例同时开着
            with start_mock_llm() as mock:
                outputs[name] = run(name, mock.base_url)
        elif name not in SKIP:
            outputs[name] = run(name)
    for title, shown in BLOCK.findall(page):
        script = next((name for name in outputs if name in title), None)
        if script is None:
            problems.append(f"输出块「{title}」没有写明来自哪个示例")
        elif problem := difference(shown, outputs[script], title):
            problems.append(f"{script} 的输出和课文不一致\n{problem}")
        checked += 1
    if untitled := page.count('```text title="运行输出"'):
        problems.append(f"有 {untitled} 个输出块的标题没有写来自哪个示例")
    for name in scripts:
        if name not in SKIP and Path(name).stem not in page:
            problems.append(f"{name} 没有在课文里出现")
    if problems:
        raise SystemExit("\n\n".join(problems))
    print(f"{len(outputs)} 个示例都跑完了，{checked} 段输出和课文一致。")


if __name__ == "__main__":
    main()
