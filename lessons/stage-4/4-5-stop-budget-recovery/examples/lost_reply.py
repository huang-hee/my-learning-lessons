"""写入执行了，回应丢了。有没有幂等键，结局不同。不请求模型。"""

import asyncio

import use_solution  # noqa: F401
from agent import run_agent
from chat import ChatMessage, Choice
from desk import Desk
from show import answer, show_ledger, tool_call
from state import Limits, settle, start_run


# region lost
async def lose_reply(name: str) -> None:
    async def model(messages: list[ChatMessage], max_output: int) -> Choice:
        if messages[-1]["role"] == "tool":
            return answer("做好了。")
        return tool_call(name, '{"text":"周五休息"}')

    desk = Desk(faults={name: ["lost_reply"]})
    run = start_run("请处理")
    await run_agent(run, model, desk, Limits())
    show_ledger(run)
    print(f"  实际有 {len(desk.drafts)} 份草稿，{len(desk.emails)} 封邮件")

    if run.pending and run.pending.unsure:
        await run_agent(run, model, desk, Limits())
        print(f"  没核对就接着跑：{run.status}，仍是 {len(desk.emails)} 封邮件")
        settle(run, "call_1", {"sent": True})  # 去发件箱看过，确实发出去了
        await run_agent(run, model, desk, Limits())
        print(f"  核对之后接着跑：{run.status}，仍是 {len(desk.emails)} 封邮件")


# endregion lost


if __name__ == "__main__":
    print("save_draft，对方认幂等键")
    asyncio.run(lose_reply("save_draft"))
    print("send_email，没有幂等键")
    asyncio.run(lose_reply("send_email"))
