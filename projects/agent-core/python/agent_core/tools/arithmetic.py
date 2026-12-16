import math
import re
from typing import NoReturn

from agent_core.tools.base import ToolError

NUMBER = re.compile(r"[0-9]+(?:\.[0-9]*)?|\.[0-9]+")


# region 四则运算解析器
def evaluate(source: str) -> float:
    """递归下降解析四则运算，不用 eval：表达式来自模型，可能被提示注入操纵，
    交给语言自带的求值功能等于允许执行任意代码。

    文法（优先级从低到高）：
      expression = term (("+" | "-") term)*
      term       = factor (("*" | "/") factor)*
      factor     = ("+" | "-") factor | number | "(" expression ")"
    """
    parser = Parser(source)
    value = parser.parse_expression()
    parser.expect_end()
    # 和 JavaScript 不同，Python 的浮点数溢出不报错而是得到 inf，结果同样要检查
    if not math.isfinite(value):
        raise ToolError("计算结果不是有限数值")
    return value


class Parser:
    def __init__(self, source: str) -> None:
        self._source = source
        self._position = 0

    def parse_expression(self) -> float:
        value = self._parse_term()
        while True:
            if self._consume("+"):
                value += self._parse_term()
            elif self._consume("-"):
                value -= self._parse_term()
            else:
                return value

    def _parse_term(self) -> float:
        value = self._parse_factor()
        while True:
            if self._consume("*"):
                value *= self._parse_factor()
            elif self._consume("/"):
                divisor = self._parse_factor()
                # JavaScript 里 1/0 得到 Infinity，Python 里直接抛 ZeroDivisionError
                if divisor == 0:
                    raise ToolError("除数不能为零")
                value /= divisor
            else:
                return value

    def _parse_factor(self) -> float:
        if self._consume("+"):
            return self._parse_factor()
        if self._consume("-"):
            return -self._parse_factor()
        if self._consume("("):
            value = self.parse_expression()
            if not self._consume(")"):
                self._fail("缺少右括号")
            return value
        return self._parse_number()

    def _parse_number(self) -> float:
        self._skip_spaces()
        match = NUMBER.match(self._source, self._position)
        if match is None:
            self._fail("这里应该是数字")
        self._position = match.end()
        return float(match.group())

    def expect_end(self) -> None:
        self._skip_spaces()
        if self._position < len(self._source):
            self._fail("多余的字符")

    def _consume(self, symbol: str) -> bool:
        self._skip_spaces()
        if self._source.startswith(symbol, self._position):
            self._position += 1
            return True
        return False

    def _skip_spaces(self) -> None:
        while self._source.startswith(" ", self._position):
            self._position += 1

    def _fail(self, reason: str) -> NoReturn:
        raise ToolError(f"表达式不合法：{reason}（第 {self._position + 1} 个字符）")


# endregion 四则运算解析器
