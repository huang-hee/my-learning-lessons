import json
from pathlib import Path

import pytest

from agent_core.tools.arithmetic import evaluate
from agent_core.tools.base import ToolError
from agent_core.tools.registry import TOOLS, find_tool

SPEC = Path(__file__).resolve().parents[2] / "spec" / "schemas" / "tools.schema.json"


@pytest.mark.parametrize(
    ("expression", "value"),
    [("1+2", 3), ("(1+2)*3", 9), ("-2 * -3", 6), ("7/2", 3.5), (".5+1.", 1.5), ("2-3-4", -5)],
)
def test_arithmetic(expression: str, value: float) -> None:
    assert evaluate(expression) == value


@pytest.mark.parametrize("expression", ["1/0", "1/(2-2)", "9" * 400 + "*10", "1+", "(1", "1)", ""])
def test_arithmetic_errors_are_tool_errors(expression: str) -> None:
    with pytest.raises(ToolError):
        evaluate(expression)


def test_parameters_are_the_spec_schemas_verbatim() -> None:
    spec = json.loads(SPEC.read_text())["$defs"]
    for name, tool in TOOLS.items():
        assert tool.parameters() == spec[f"{name}_arguments"], name


@pytest.mark.parametrize(
    ("name", "args", "invalid"),
    [
        ("calculator", {"expression": "1+2"}, []),
        ("calculator", {"expression": "1+2\n"}, ["expression"]),
        ("calculator", {"expression": "١+٢"}, ["expression"]),
        ("calculator", {"expr": "1"}, ["expr", "expression"]),
        ("slow_task", {"seconds": 1}, []),
        ("slow_task", {"seconds": 1.0}, []),
        ("slow_task", {"seconds": True}, ["seconds"]),
        ("slow_task", {"seconds": "1"}, ["seconds"]),
        ("slow_task", {"seconds": 1.5}, ["seconds"]),
        ("slow_task", {"seconds": 61}, ["seconds"]),
        ("save_note", {"title": "", "content": "x" * 2001}, ["content", "title"]),
        ("save_note", {"title": "😀" * 100, "content": "x"}, []),
    ],
)
def test_validate_follows_json_schema(
    name: str, args: dict[str, object], invalid: list[str]
) -> None:
    tool = find_tool(name)
    assert tool is not None
    assert tool.validate(args) == invalid
