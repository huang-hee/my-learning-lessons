from typing import Annotated

from pydantic import Field

from agent_core.tools.arithmetic import evaluate
from agent_core.tools.base import Tool, ToolArguments, ToolContext, ToolOutput


class CalculatorArguments(ToolArguments):
    """四则运算，自动执行"""

    # pattern 由 Pydantic 用 Rust 的正则引擎检查，$ 只匹配结尾。
    # 自己用 Python 的 re 检查时要用 fullmatch：re.match("^...$") 会放过末尾多一个 \n 的字符串
    expression: Annotated[
        str,
        Field(
            description="只含数字、小数点、+ - * /、括号和空格",
            min_length=1,
            max_length=200,
            pattern=r"^[0-9+\-*/(). ]+$",
        ),
    ]


class Calculator(Tool[CalculatorArguments]):
    name = "calculator"
    description = "计算只含数字、小数点、+ - * /、括号的四则运算表达式"
    arguments = CalculatorArguments

    async def run(self, args: CalculatorArguments, context: ToolContext) -> ToolOutput:
        value = evaluate(args.expression)
        # JavaScript 只有一种数字，3 就是 3；Python 的 1+2 算出来是 3.0，json.dumps 会写成 3.0。
        # 整数值按 int 输出，交给模型和写进 tool 消息的文本才和规格的示例 {"value":3} 一样
        return ToolOutput({"value": int(value) if value.is_integer() else value})
