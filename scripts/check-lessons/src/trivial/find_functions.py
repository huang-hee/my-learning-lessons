"""从标准输入读 Python 源码，列出最外层函数的位置，写成 JSON。由 trivial/index.ts 调用。

只列模块里和类里的函数，函数里面嵌套的不列。__init__ 不列：字段在那里赋值，提前返回会变成另一种错误。
"""

import ast
import json
import sys


def functions(body, prefix):
    for node in body:
        if isinstance(node, ast.ClassDef):
            yield from functions(node.body, f"{prefix}{node.name}.")
        elif isinstance(node, ast.If | ast.Try | ast.With):
            yield from functions(node.body, prefix)
        elif isinstance(node, ast.FunctionDef | ast.AsyncFunctionDef) and node.name != "__init__":
            first = node.body[0]
            is_docstring = (
                isinstance(first, ast.Expr)
                and isinstance(first.value, ast.Constant)
                and isinstance(first.value.value, str)
            )
            target = node.body[1] if is_docstring and len(node.body) > 1 else first
            decorators = getattr(target, "decorator_list", [])
            line = decorators[0].lineno if decorators else target.lineno
            yield {
                "name": f"{prefix}{node.name}",
                "line": line,
                "column": target.col_offset,
                "sameLine": target.lineno == node.lineno,
                "start": node.lineno,
                "end": node.end_lineno,
            }


source = sys.stdin.buffer.read().decode("utf-8")
print(json.dumps(list(functions(ast.parse(source).body, ""))))
