"""带参数的装饰器忘了写括号：retry 立刻报错，timed 却悄悄出错。

运行：uv run python -m examples.forgot_parens
"""

from solution.decorators import retry, timed

# region retry
try:

    @retry  # 忘了括号：等于 fetch = retry(fetch)
    def fetch(url):
        return url

except TypeError as error:
    print(f"@retry：定义函数时就报错 TypeError: {error}")
# endregion retry


# region timed
@timed  # 忘了括号：等于 summarize = timed(summarize)，summarize 被当成了 report
def summarize(text):
    return text[:10]


result = summarize("一段很长的会话内容")
print(f"@timed：没有报错，但 summarize(...) 返回的是一个函数 {result.__qualname__}")
# endregion timed
