"""7.5 判题：修好差旅问答服务。每个测试的 docstring 第一行就是判题输出里的要求。"""

import asyncio
from collections.abc import Callable
from types import ModuleType
from typing import Any

from conftest import OpenLab
from lesson_kit import await_within, explain, import_target, target_dir

QUESTION = "北京住宿标准"


def fail(note: str, *, expected: object, actual: object) -> None:
    raise AssertionError(explain(note, expected=expected, actual=actual))


async def reach(ready: Callable[[], bool], note: str, *, expected: str, actual: str) -> None:
    """等到 ready() 为真，最多 5 秒。"""
    for _ in range(500):
        if ready():
            return
        await asyncio.sleep(0.01)
    fail(note, expected=expected, actual=actual)


# 函数、原因代码和第一条对不上的日志。日志里的行号由 incident.txt 决定
FAULTS = {
    "HEALTH_TIMEOUT": ("healthz timeout 200ms (1)", "readable", "loop_blocked"),
    "MODEL_REFUSED": ("desk      r5  slot returned", "ask_model", "slot_released_early"),
    "NO_EVIDENCE": ("readable=0", "find", "cut_before_filter"),
}


def test_diagnosis() -> None:
    """诊断记录写对了三处故障从哪一行开始、出在哪个函数、是什么原因"""
    diagnosis = import_target("diagnosis")
    log = (target_dir() / "incident.txt").read_text(encoding="utf-8").splitlines()
    problems = []
    for name, (first, function, reason) in FAULTS.items():
        line = next(number for number, text in enumerate(log, start=1) if first in text)
        filled = getattr(diagnosis, name, None)
        if not isinstance(filled, tuple) or len(filled) != 3:
            problems.append(f"{name} 应该是（行号, 函数名, 原因代码）三项，现在是 {filled!r}")
            continue
        if filled == (0, "", ""):
            problems.append(f"{name} 还没有填")
            continue
        wrote_line, wrote_function, wrote_reason = filled
        if not isinstance(wrote_line, int) or not 1 <= wrote_line <= len(log):
            problems.append(f"{name} 的行号 {wrote_line!r} 不在 1～{len(log)} 里")
        elif wrote_line != line:
            side = "前面" if wrote_line > line else "后面"
            problems.append(
                f"{name} 填了第 {wrote_line} 行「{log[wrote_line - 1][13:]}」，"
                f"第一处对不上的地方在它{side}"
            )
        if wrote_function != function:
            problems.append(f"{name} 的函数填了 {wrote_function!r}，毛病不在那里")
        if wrote_reason != reason:
            problems.append(f"{name} 的原因填了 {wrote_reason!r}，和日志对不上")
    if problems:
        fail(
            "diagnosis.py 里有对不上 incident.txt 的地方",
            expected="三处故障的行号、函数和原因都能从日志和 desk.py 里找到依据",
            actual="；".join(problems),
        )


async def test_loop_stays_free(open_lab: OpenLab) -> None:
    """查权限要等旧系统，这时健康检查照样马上答复"""
    async with open_lab() as lab:
        lab.directory.hold()
        lab.ask()
        await reach(
            lambda: lab.directory.started > 0,
            "提问以后，一直没有去查权限",
            expected="answer 先用 directory.libraries_of 查这个人能读哪几个库",
            actual="5 秒内没有调用 libraries_of",
        )
        # 权限目录按住没放。占住事件循环的写法，要等它结束才轮得到这一行
        if lab.directory.running == 0:
            fail(
                "权限目录还没答复时来了一次健康检查，事件循环正被查权限占着",
                expected="查权限在别的线程里等，事件循环空着，健康检查马上答复",
                actual="查权限结束以后，健康检查才轮到运行",
            )
        assert lab.desk.health() == {"status": "ok"}


async def two_running(lab: Any) -> list[asyncio.Task[Any]]:
    """按住模型，让两个提问占满名额。"""
    lab.model.hold()
    tasks = [lab.ask(), lab.ask()]
    await reach(
        lambda: lab.model.running == 2,
        "两个人同时提问，名额有两个",
        expected="两个调用都到了模型那边",
        actual="5 秒内没有都到",
    )
    return tasks


async def abandon_two(lab: Any) -> None:
    """两个提问占满名额，模型按住不答，两个人都等到超时走了。"""
    tasks = await two_running(lab)
    for task in tasks:
        task.cancel()
    _, waiting = await asyncio.wait(tasks, timeout=2)
    if waiting:
        fail(
            "提问的人等到超时走了，模型还没有写完",
            expected="answer 马上结束，用户立刻看到超时的提示",
            actual=f"2 秒后还有 {len(waiting)} 个 answer 没有结束，陪着模型一起等",
        )


async def test_slot_follows_call(open_lab: OpenLab) -> None:
    """等的人超时走了，没结束的模型调用仍占着名额"""
    async with open_lab() as lab:
        for task in await two_running(lab):
            task.cancel()
        later = lab.ask()
        await lab.settle()
        if lab.model.running > 2:
            fail(
                "两个人超时走了，他们的模型调用还在跑，这时第三个人来提问",
                expected="第三个排队，等模型那边真的空出来",
                actual=f"模型那边同时有 {lab.model.running} 个在跑，合同只许 2 个，会返回 429",
            )
        lab.model.release()
        await await_within(
            later, seconds=5, note="前两个调用结束以后，第三个应该轮到，并且拿到回答"
        )


async def test_leaves_at_once(open_lab: OpenLab) -> None:
    """等的人超时以后马上返回，不用陪着模型写完"""
    async with open_lab() as lab:
        await abandon_two(lab)


async def test_slot_comes_back(open_lab: OpenLab) -> None:
    """模型调用不管成功、失败还是没人等了，结束以后名额都还回来，不少还也不多还"""
    async with open_lab() as lab:
        lab.model.error = RuntimeError("模型服务断开了连接")
        failed = await await_within(
            asyncio.gather(*(lab.ask() for _ in range(3)), return_exceptions=True),
            seconds=5,
            note="三次调用都失败，也应该很快返回",
        )
        if not all(isinstance(result, RuntimeError) for result in failed):
            fail(
                "模型调用抛出了异常",
                expected="异常原样交给调用 answer 的人",
                actual=[repr(result) for result in failed],
            )
        lab.model.error = None
        await abandon_two(lab)
        lab.model.release()
        await await_within(
            asyncio.gather(*(lab.ask() for _ in range(3))),
            seconds=5,
            note="失败过三次、超时过两次，模型调用都已经结束，名额应该全部还了回来",
        )
        # 三种结局都走过了。多还过名额，这时会超过两个
        lab.model.hold()
        crowd = [lab.ask() for _ in range(6)]
        await lab.settle()
        if lab.model.running > 2:
            fail(
                "成功、失败、超时都经历过以后，6 个人同时提问",
                expected="模型那边同时只有 2 个在跑，其余的排队",
                actual=f"同时有 {lab.model.running} 个在跑，有的调用把名额还了不止一次",
            )
        lab.model.release()
        await await_within(
            asyncio.gather(*crowd), seconds=5, note="模型放开以后，6 个人都应该拿到回答"
        )


async def test_queue_leaves(open_lab: OpenLab) -> None:
    """还在排队就走掉的提问，不再去调用模型"""
    async with open_lab() as lab:
        first, second = await two_running(lab)
        queued = lab.ask()
        await lab.settle()
        queued.cancel()
        await asyncio.wait([queued], timeout=2)
        lab.model.release()
        await await_within(
            asyncio.gather(first, second), seconds=5, note="前两个人应该照常拿到回答"
        )
        await lab.settle()
        if lab.model.started != 2:
            fail(
                "第三个人排队时就走了",
                expected="模型一共被调用 2 次",
                actual=f"调用了 {lab.model.started} 次，多出来的回答没有人看，照样要付钱",
            )


def refs(answer: Any) -> list[str]:
    return [clause.ref for clause in answer.sources]


async def test_not_crowded_out(open_lab: OpenLab, desk: ModuleType) -> None:
    """读得到的条款，不会被更像问题、但读不到的条款挤掉"""
    clause = import_target("policies").Clause
    # 差旅库里两条有关，像的程度不同；另外两条和住宿无关，排在前面，不该拿来凑数
    best = clause("travel", "hotel-cap", 7, "各地住宿标准以这张表为准")
    second = clause("travel", "hotel-receipt", 5, "住宿发票要写公司全称")
    readable = [
        clause("travel", "train-seat", 3, "高铁可以订二等座"),
        clause("travel", "taxi-night", 1, "晚上十点以后可以打车"),
        second,
        best,
    ]
    # 条数要远多于有人会写的截断数。第二种让两条有关的一头一尾，
    # 截在中间哪里，都只剩前一条，「一条不剩才重找」也救不回来
    for text, place in (
        (QUESTION, "都比读得到的更像这个问题"),
        ("住宿费按标准", "像的程度在读得到的两条之间"),
    ):
        finance = [clause("finance", f"audit-{n}", 1, f"{text}抽查第 {n} 批") for n in range(3_000)]
        async with open_lab([*finance, *readable]) as lab:
            answer = await await_within(
                lab.desk.answer("lin", QUESTION), seconds=5, note="lin 问住宿标准"
            )
        if refs(answer) != [best.ref, second.ref]:
            fail(
                f"财务库有几千条，{place}，lin 读不到；差旅库里两条有关、两条无关，他都读得到",
                expected=f"出处是有关的两条，更像的在前：{[best.ref, second.ref]}",
                actual=refs(answer) or answer.text,
            )


async def test_no_leak(open_lab: OpenLab) -> None:
    """回答和出处里，不出现提问的人读不到的条款；最多三条，最像的排前面"""
    async with open_lab() as lab:
        lin = await await_within(lab.desk.answer("lin", QUESTION), seconds=5, note="lin 提问")
        mei = await await_within(lab.desk.answer("mei", QUESTION), seconds=5, note="mei 提问")
        stranger = await await_within(
            lab.desk.answer("nobody", QUESTION), seconds=5, note="没有任何权限的人提问"
        )
        model_calls = lab.model.started
    for who, answer in (("lin ", lin), ("没有任何权限的人", stranger)):
        leaked = [ref for ref in refs(answer) if who != "lin " or not ref.startswith("travel/")]
        if leaked or "退回" in answer.text or "预算" in answer.text:
            fail(
                f"{who}读不到财务库",
                expected="回答和出处里都没有财务库的条款",
                actual=f"出处 {refs(answer)}，回答 {answer.text!r}",
            )
    if refs(mei) != ["finance/hotel-audit@4", "finance/hotel-budget@2", "finance/hotel-contract@1"]:
        fail(
            "mei 两个库都读得到",
            expected="最像问题的三条，按 rank 给的顺序",
            actual=refs(mei),
        )
    if model_calls > 2:
        fail(
            "没有任何权限的人提问，找不到依据",
            expected="不调用模型，直接说没有找到",
            actual=f"三个人提问，模型被调用了 {model_calls} 次",
        )


async def verdict(check: Any, lab_module: ModuleType, desk_class: Any) -> str | None:
    """在一份服务上跑一次检查：没报问题返回 None，报了就返回说明。"""
    async with lab_module.Lab(desk_class) as lab:
        try:
            async with asyncio.timeout(10):
                await check(lab)
        except (AssertionError, TimeoutError) as error:
            return str(error) or type(error).__name__
    return None


async def test_recheck(lab: ModuleType) -> None:
    """复查脚本放过修好的服务，三种故障重新出现时都能报出来"""
    from faulty import FAULTY, SOUND

    recheck = import_target("recheck")
    for name, broken in FAULTY.items():
        check = getattr(recheck, name)
        for title, desk_class in SOUND.items():
            complaint = await verdict(check, lab, desk_class)
            if complaint is not None:
                fail(
                    f"拿 {name} 检查{title}，它没有故障",
                    expected="安静返回",
                    actual=f"报了问题：{complaint}",
                )
        for title, desk_class in broken.items():
            if await verdict(check, lab, desk_class) is None:
                fail(
                    f"拿 {name} 检查{title}",
                    expected="用 assert 报出问题",
                    actual="没有报，这处故障再出现时发现不了",
                )
