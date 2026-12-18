"""参数的五种形式，以及按名字传错参数时 Python 和 JavaScript 的不同反应。

运行：uv run python -m examples.params
"""


# region kinds
def create_session(owner_id, /, title="新会话", *tags, pinned=False, **extra):
    # owner_id：仅位置；title：普通（位置、名字都行）；*tags：多出来的位置参数
    # pinned：仅关键字（写在 * 之后）；**extra：多出来的关键字参数
    return f"owner_id={owner_id!r} title={title!r} tags={tags} pinned={pinned} extra={extra}"


print(create_session("u1"))
print(create_session("u1", "周报", "工作", "草稿", pinned=True, source="web"))
# endregion kinds


# region typo
def rename(session_id, *, title):
    return f"{session_id} 改名为 {title}"


for label, call in [
    ("仅位置参数按名字传", lambda: create_session(owner_id="u1")),
    ("仅关键字参数按位置传", lambda: rename("s1", "周报")),
    ("名字拼错了", lambda: rename("s1", titel="周报")),
]:
    try:
        call()
    except TypeError as error:
        print(f"{label}：TypeError: {error}")
# endregion typo
