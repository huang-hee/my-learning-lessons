"""自检：正文和 4.6 的压缩放在一起。放得下就不报错，不丢、不重复，历史一直合法。不属于判题。

用 examples/full_agent.py 里的 Prepare，和课文讲的是同一份代码。
"""

import asyncio
import json
import sys
import tempfile
from pathlib import Path

LESSON = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(LESSON / "examples"))

from full_agent import Prepare  # noqa: E402  （它把 4.5、4.6 的目录放进 sys.path）

from context import InputTooLarge, Window, append, to_messages  # noqa: E402  # isort: skip
from history import find_problem  # noqa: E402
from skill_catalog import Source, collect  # noqa: E402
from skill_session import SYSTEM, SkillSession, contains, skill_block  # noqa: E402
from state import start_run  # noqa: E402
from tokens import count_message  # noqa: E402


def open_session(root: Path, sizes: list[int]) -> SkillSession:
    for index, lines in enumerate(sizes):
        folder = root / f"s{index}"
        folder.mkdir(exist_ok=True)
        body = f"# 流程{index}\n" + f"第{index}份操作说明的一行内容。\n" * lines
        header = f"---\nname: s{index}\ndescription: 查询。用户问时使用。\n---\n"
        (folder / "SKILL.md").write_text(header + body, encoding="utf-8")
    return SkillSession(collect([Source("自检", root, trusted=True)]))


def activate(session: SkillSession, name: str, call_id: str) -> list:
    arguments = json.dumps({"name": name})
    call = {"id": call_id, "type": "function"}
    call["function"] = {"name": "activate_skill", "arguments": arguments}
    content = json.dumps(session.execute("activate_skill", arguments), ensure_ascii=False)
    return [
        {"role": "assistant", "content": None, "tool_calls": [call]},
        {"role": "tool", "tool_call_id": call_id, "content": content},
    ]


async def ratios(root: Path) -> None:
    """正文占上限的 40%、59%、80%，每份后面还读一份长资料，都要能一直聊下去。"""
    for number, share in enumerate((40, 59, 80)):
        for count in (1, 3, 5):
            folder = root / f"{number}-{count}"
            folder.mkdir()
            session = open_session(folder, [300] * count)
            bodies = [skill_block(session.load(f"s{i}", [f"s{i}"])) for i in range(count)]
            session.active.clear()
            total = sum(count_message({"role": "user", "content": body}) for body in bodies)
            limit = total * 100 // share
            window = Window(limit, limit * 3 // 4, limit * 45 // 100, 300, 3)
            prepare, run = Prepare(session, window), start_run("开始", [SYSTEM])
            for index in range(count + 30):
                if index < count:
                    run.messages += activate(session, f"s{index}", f"c{index}")
                    await check(session, prepare, run)
                    run.messages += read_long(f"r{index}", limit // 10)
                    await check(session, prepare, run)
                run.messages.append({"role": "assistant", "content": "答" * (limit // 40)})
                run.messages.append({"role": "user", "content": "下一个问题"})
                await check(session, prepare, run)
        print(f"  正文占上限 {share}%，1、3、5 份各聊 30 轮：每次都发得出去")


def read_long(call_id: str, length: int) -> list:
    call = {"id": call_id, "type": "function"}
    call["function"] = {"name": "read_reference", "arguments": "{}"}
    return [
        {"role": "assistant", "content": None, "tool_calls": [call]},
        {"role": "tool", "tool_call_id": call_id, "content": "资" * length},
    ]


async def edge(root: Path) -> None:
    """刚好放得下就发，多一个 token 也不行。两条路都查：正文在最后一组里，正文要补回。"""
    session = open_session(root, [300, 200])
    run = start_run("问", [SYSTEM])
    run.messages += activate(session, "s0", "c0")
    run.messages += [{"role": "assistant", "content": "答" * 900}] + activate(session, "s1", "c1")
    question = {"role": "user", "content": "那住宿呢？"}
    for title, messages in (
        ("正文在最后一组里", run.messages),
        ("两份都要补回", [*run.messages, question]),
    ):
        run.messages = messages
        roomy = Prepare(session, Window(9**9, 0, 0, 0, 1))
        roomy.context = append(roomy.context, messages[1:])
        least = sum(map(count_message, session.restore(to_messages(roomy.smallest()))))
        for limit in (least, least + 1, least + 40):
            window = Window(limit, int(limit * 0.75), int(limit * 0.45), 300, 3)
            await check(session, Prepare(session, window), run)
        tight = Window(least - 1, int(least * 0.75), int(least * 0.45), 300, 3)
        try:
            await Prepare(session, tight)(run)
        except InputTooLarge as error:
            assert "还差 1 token" in str(error) and "s0 " in str(error), error
            print(f"  {title}，刚好 {least} 能发；{error}")
        else:
            raise AssertionError(f"{title}：少一个 token 应该放不下")


async def long_talk(root: Path, limit: int) -> None:
    """12 轮，5 份 Skill，每份激活两次，每一步都检查。"""
    session = open_session(root, [40] * 5)
    prepare, run = Prepare(session, Window(limit, 3000, 2000, 200, 1)), start_run("开始", [SYSTEM])
    for turn in range(12):
        run.messages.append({"role": "user", "content": f"第 {turn} 轮的问题"})
        for again in range(2 if turn < 5 else 0):
            run.messages += activate(session, f"s{turn}", f"c{turn}-{again}")
            await check(session, prepare, run)
        run.messages.append({"role": "assistant", "content": "答" * 300})
        run.messages.append({"role": "user", "content": "继续"})
        await check(session, prepare, run)
        run.messages.append({"role": "assistant", "content": "好的"})
    print(f"  上限 {limit}，12 轮，{len(run.messages)} 条历史：正文没有丢，也没有重复")


async def check(session: SkillSession, prepare: Prepare, run) -> None:
    sent = await prepare(run)
    assert sum(map(count_message, sent)) <= prepare.window.limit
    counts = [sum(contains(m, skill) for m in sent) for skill in session.active.values()]
    assert set(counts) <= {1}, counts
    assert find_problem(sent) is None, find_problem(sent)


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as folder:
        asyncio.run(ratios(Path(folder).resolve()))
    with tempfile.TemporaryDirectory() as folder:
        asyncio.run(edge(Path(folder).resolve()))
    # 上限 6000 时按整轮保护会放不下，走的是补回
    for limit in (12000, 6000):
        with tempfile.TemporaryDirectory() as folder:
            asyncio.run(long_talk(Path(folder).resolve(), limit))
