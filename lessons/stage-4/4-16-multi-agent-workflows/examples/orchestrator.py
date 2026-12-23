"""编排者拆任务，执行者同时去做：拆成几件、每件查什么，由模型决定。请求本机的模拟模型。"""

import asyncio

import use_solution  # noqa: F401
from lesson_kit import start_mock_llm

from real_agents import CUES, TEXT, make_researcher
from roles import ChatMessage, JsonObject, Role, Studio, Tool, call, run_role, say

MAX_TASKS = 4  # 一共最多派几件活
AT_ONCE = 2  # 同时最多几个人在干

FIELDS: JsonObject = {"topic": TEXT, "source": {"type": "string", "enum": ["handbook", "faq"]}}
TASK: JsonObject = {
    "type": "object",
    "properties": FIELDS,
    "required": list(FIELDS),
    "additionalProperties": False,
}
TASKS: JsonObject = {"type": "array", "items": TASK}


# region lead
async def lead(goal: str, studio: Studio) -> str:
    research, seats = make_researcher(studio), asyncio.Semaphore(AT_ONCE)
    given = 0

    async def look_up(task: JsonObject) -> JsonObject:
        try:
            async with seats:
                found = await research(task["topic"], task["source"])
        except (OSError, KeyError) as error:  # 一件没查成，不影响其他几件
            return {**task, "error": str(error)}
        return {**task, "found": [item.text for item in found]}

    async def delegate(tasks: list[JsonObject]) -> JsonObject:
        nonlocal given
        accepted = tasks[: MAX_TASKS - given]
        given += len(accepted)
        async with asyncio.TaskGroup() as group:
            work = [group.create_task(look_up(task)) for task in accepted]
        late = [{**task, "error": f"最多派 {MAX_TASKS} 件"} for task in tasks[len(accepted) :]]
        return {"tasks": [item.result() for item in work] + late}

    role = Role(
        name="lead",
        instructions=(
            "你负责把问题拆成几件互不依赖的查询，用 delegate 一起派出去，看完结果再作答。\n"
            "- 每件只查一个主题、一个来源，写清楚，执行者看不到用户的原话。\n"
            "- 查不到的要在答复里说明，不要自己编。"
        ),
        tools={"delegate": Tool("派出几件查询，返回查到的原文。", {"tasks": TASKS}, delegate)},
        max_steps=3,
    )
    answer, results = await run_role(role, goal, studio)
    show([task for _, result in results for task in result["tasks"]])
    return answer


# endregion lead


def show(tasks: list[JsonObject]) -> None:
    for task in tasks:
        print(f"  到 {task['source']} 查 {task['topic']}：{task.get('found', task.get('error'))}")


# region lead-cue
def lead_cue(messages: list[ChatMessage]) -> str:
    if messages[-1]["role"] == "tool":
        return say("报销要行程单，电子的可以传原件；订酒店前先提交出差申请。签证没有查到规定。")
    asks = [("差旅报销", "handbook"), ("差旅报销", "faq"), ("酒店预订", "handbook")]
    asks += [("签证", "handbook"), ("签证", "faq")]
    return call(("delegate", {"tasks": [{"topic": t, "source": s} for t, s in asks]}))


# endregion lead-cue


async def main(base_url: str) -> None:
    studio = Studio(base_url, {**CUES, "lead": lead_cue})
    print("  答复：" + await lead("下周出差，报销、酒店、签证各要注意什么？", studio))
    people = [name for name, _ in studio.runs]
    print(f"  请求模型 {studio.meter.requests} 次，执行者 {people.count('researcher')} 个")


if __name__ == "__main__":
    with start_mock_llm() as mock:
        asyncio.run(main(mock.base_url))
