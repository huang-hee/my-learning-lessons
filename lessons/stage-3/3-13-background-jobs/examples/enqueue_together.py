"""新建会话并入队：分开提交和放进同一个事务，各会留下什么。"""

from psycopg import AsyncConnection
from psycopg.rows import TupleRow

from examples.support import JobStore, execute, fetch, run, temporary_url


async def add_session(conn: AsyncConnection[TupleRow]) -> None:
    await conn.execute("insert into sessions values ('ses_new', 'alice', '新会话', now(), now())")


def report(url: str) -> None:
    sessions, jobs = fetch(
        url,
        "select (select count(*) from sessions where id = 'ses_new'), (select count(*) from jobs)",
    )
    print(f"  会话 {sessions} 个，任务 {jobs} 个")
    execute(url, "delete from jobs")
    execute(url, "delete from sessions where id = 'ses_new'")


# region separate
async def separate(url: str) -> None:
    async with await AsyncConnection.connect(url) as conn:
        await add_session(conn)
    raise ConnectionError("提交会话之后、入队之前，进程出了问题")


# endregion separate


# region other-connection
async def other_connection(url: str) -> None:
    async with await AsyncConnection.connect(url) as conn:
        await add_session(conn)
        job_id = await JobStore(url).enqueue("alice", "ses_new", ["A"])
        print(f"  enqueue 返回：{job_id}")


# endregion other-connection


# region together
async def together(url: str, *, broken: bool) -> None:
    async with await AsyncConnection.connect(url) as conn:
        await add_session(conn)
        await JobStore(url).enqueue("alice", "ses_new", ["A"], conn=conn)
        if broken:
            raise ConnectionError("入队之后、提交之前，进程出了问题")


# endregion together


async def main(url: str) -> None:
    print("① 会话先提交，再入队")
    try:
        await separate(url)
    except ConnectionError as error:
        print(f"  {error}")
    report(url)
    print("② 在会话的事务里入队，但入队自己开了连接")
    await other_connection(url)
    report(url)
    print("③ 入队用会话的那条连接，中途出错")
    try:
        await together(url, broken=True)
    except ConnectionError as error:
        print(f"  {error}")
    report(url)
    print("④ 入队用会话的那条连接，正常提交")
    await together(url, broken=False)
    report(url)


if __name__ == "__main__":
    with temporary_url() as database_url:
        run(main(database_url))
