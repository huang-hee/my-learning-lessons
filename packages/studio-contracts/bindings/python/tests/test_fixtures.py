"""和契约包 fixtures/ 里的样例对：该收的收、该拒的拒，读进来再写回去内容不变。"""

import json
import re
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import pytest
from pydantic import TypeAdapter, ValidationError

from studio_contracts import base, executor
from studio_contracts.assets import RULE, Agent, Plan, PluginManifest, Position, Workflow
from studio_contracts.events import (
    EVENT_DATA,
    Event,
    HumanRequested,
    ParentRun,
    RunAgent,
    ToolCompleted,
)

ROOT = Path(__file__).parents[3]
FIXTURES = ROOT / "fixtures"

ASSETS: dict[str, TypeAdapter[Any]] = {
    "workflow": TypeAdapter(Workflow),
    "plan": TypeAdapter(Plan),
    "manifest": TypeAdapter(PluginManifest),
    "rule": RULE,
    "agent": TypeAdapter(Agent),
}


def samples(directory: str, suffix: str) -> list[Any]:
    """一个目录里的样例，不含和它放在一起的 *.expect.json、*.catalog.json。"""
    paths = sorted((FIXTURES / directory).glob(f"*{suffix}"))
    found = [path for path in paths if path.name.count(".") == 1]
    assert found, f"{directory} 里没有找到样例"
    return [pytest.param(path, id=str(path.relative_to(FIXTURES))) for path in found]


def lines(path: Path) -> Iterator[str]:
    yield from path.read_text("utf-8").rstrip("\n").split("\n")


def same(before: Any, after: Any) -> bool:
    """逐个值比。== 会把 1、1.0、True 当成相同的。"""
    if type(before) is not type(after):
        return False
    if isinstance(before, dict):
        return before.keys() == after.keys() and all(
            same(before[key], after[key]) for key in before
        )
    if isinstance(before, list):
        return len(before) == len(after) and all(map(same, before, after))
    return bool(before == after)


def round_trip(adapter: TypeAdapter[Any], text: str) -> Any:
    value = adapter.validate_json(text)
    assert same(json.loads(text), json.loads(value.to_json()))
    return value


def round_trip_event(text: str) -> None:
    """信封和载荷各走一遍。载荷按不收未知字段的办法读，漏写的字段才看得出来。"""
    event = round_trip(TypeAdapter(Event), text)
    model = EVENT_DATA[event.type]
    payload = model.model_validate_json(json.dumps(event.data), extra="forbid")
    assert same(event.data, json.loads(payload.to_json()))


@pytest.mark.parametrize("path", [p for kind in ASSETS for p in samples(f"{kind}/valid", ".json")])
def test_valid_assets(path: Path) -> None:
    round_trip(ASSETS[path.parts[-3]], path.read_text("utf-8"))


@pytest.mark.parametrize(
    "path", [p for kind in ASSETS if kind != "plan" for p in samples(f"{kind}/invalid", ".json")]
)
def test_invalid_assets(path: Path) -> None:
    kind, text = path.parts[-3], path.read_text("utf-8")
    expect = path.with_suffix(".expect.json").read_text("utf-8")
    if kind == "workflow" and not re.search(r'"(schema_violation|invalid_json)"', expect):
        # 只有编译器判得出的问题，这里照常读进来
        round_trip(ASSETS[kind], text)
        return
    with pytest.raises(ValidationError):
        ASSETS[kind].validate_json(text)


@pytest.mark.parametrize("path", samples("events/valid", ".jsonl"))
def test_valid_events(path: Path) -> None:
    for line in lines(path):
        round_trip_event(line)


@pytest.mark.parametrize("path", samples("events/invalid", ".json"))
def test_invalid_events(path: Path) -> None:
    with pytest.raises(ValidationError):
        Event.model_validate_json(path.read_text("utf-8"))


@pytest.mark.parametrize(
    "path", [*samples("events/invalid", ".jsonl"), *samples("events/tolerate", ".jsonl")]
)
def test_readable_events(path: Path) -> None:
    """整条日志才看得出的问题、不认识的字段和类型，每一条单独都读得进来。"""
    for line in lines(path):
        Event.model_validate_json(line)


def kernel_events(sample: dict[str, Any]) -> Iterator[dict[str, Any]]:
    for step in sample["steps"]:
        for event in [step["in"], *step["out"]]:
            yield {"type": event["type"], "at": step["in"]["at"], "data": event["data"]}


KERNEL = [*samples("kernel/L1", ".json"), *samples("kernel/L2", ".json")]


@pytest.mark.parametrize("path", KERNEL)
def test_kernel(path: Path) -> None:
    sample = json.loads(path.read_text("utf-8"))
    if isinstance(sample["plan"], dict):
        round_trip(ASSETS["plan"], json.dumps(sample["plan"]))
    for seq, event in enumerate(kernel_events(sample), 1):
        round_trip_event(json.dumps({"seq": seq, "run_id": sample["run_id"], **event}))


def test_every_event_type() -> None:
    events = json.loads((ROOT / "bindings/testdata/events.json").read_text("utf-8"))
    for event in events:
        round_trip_event(json.dumps(event))
    assert {event["type"] for event in events} == EVENT_DATA.keys()


@pytest.mark.parametrize("path", samples("executor/valid", ".json"))
def test_valid_executor_messages(path: Path) -> None:
    sample = json.loads(path.read_text("utf-8"))
    round_trip(TypeAdapter(getattr(executor, sample["type"])), json.dumps(sample["value"]))


@pytest.mark.parametrize("path", samples("executor/invalid", ".json"))
def test_invalid_executor_messages(path: Path) -> None:
    sample = json.loads(path.read_text("utf-8"))
    with pytest.raises(ValidationError):
        getattr(executor, sample["type"]).model_validate(sample["value"], extra="forbid")


def test_every_executor_message() -> None:
    text = (ROOT / "bindings/testdata/executor-messages.json").read_text("utf-8")
    for message in json.loads(text):
        model = getattr(executor, message["type"])
        value = model.model_validate(message["value"], extra="forbid")
        assert same(message["value"], json.loads(value.to_json()))


@pytest.mark.parametrize("path", samples("conditions", ".json"))
def test_conditions(path: Path) -> None:
    for case in json.loads(path.read_text("utf-8"))["cases"]:
        round_trip(TypeAdapter(base.Condition), json.dumps(case["condition"]))


# 重复的键收后一个，-0 读成 0；这两种由工作台 API 收资产时拦下
LENIENT = {"duplicate-key", "negative-zero"}


@pytest.mark.parametrize("path", samples("strict", ".json"))
def test_strict(path: Path) -> None:
    sample = json.loads(path.read_text("utf-8"))
    if sample["expect"]["accept"]:
        round_trip(ASSETS["manifest"], sample["text"])
    elif path.stem in LENIENT:
        ASSETS["manifest"].validate_json(sample["text"])
    else:
        with pytest.raises(ValidationError):
            ASSETS["manifest"].validate_json(sample["text"])


def test_patterns_match_schema() -> None:
    schema = json.loads((ROOT / "schemas/common.schema.json").read_text("utf-8"))
    expected = {
        name: item["pattern"] for name, item in schema["$defs"].items() if "pattern" in item
    }
    # 时间另有自己的写法，比的是去掉首尾之后的部分
    assert expected.pop("Timestamp") == f"^{base.TIMESTAMP.pattern}$"
    assert expected == base.PATTERNS


def test_nested_fields_are_ignored_in_events() -> None:
    form = {"type": "object", "later": 1}
    data = {"node": "a", "decisions": [{"id": "ok", "label": ""}], "form": form}
    event = {"seq": 1, "run_id": "run_1", "type": "human.requested"}
    event |= {"at": "2026-01-05T08:00:00.000Z", "data": data}
    payload = Event.model_validate_json(json.dumps(event)).payload()
    assert isinstance(payload, HumanRequested)
    assert payload.form is not None
    assert payload.form.type == "object"


@pytest.mark.parametrize(
    ("text", "want"),
    [
        ('{"x":1.0,"y":0}', "integer"),
        ('{"x":9007199254740992,"y":0}', "less than or equal"),
        ('{"x":true,"y":0}', "integer"),
        ('{"x":0,"y":0,"z":0}', "Extra inputs"),
    ],
)
def test_integers(text: str, want: str) -> None:

    with pytest.raises(ValidationError, match=want):
        Position.model_validate_json(text)


def test_optional_null_is_rejected() -> None:
    with pytest.raises(ValidationError, match="不能是 null"):
        base.TypeDescriptor.model_validate_json('{"type":"string","title":null}')
    binding = base.Binding.model_validate_json('{"value":null}')
    assert binding.to_json() == '{"value":null}'


@pytest.mark.parametrize(
    "value",
    [float("nan"), float("inf"), float("-inf"), "\ud83d", pytest.param(10**400, id="10**400")],
)
def test_unwritable_values_are_rejected(value: Any) -> None:
    message = executor.CompleteRequest(executor_id="exe_a1", generation=1, port="ok", output={})
    message.output["items"] = [{"rate": value}]
    with pytest.raises(ValueError):
        message.to_json()


@pytest.mark.parametrize("number", ["1e400", "-1e400", "1" + "0" * 400, "NaN", "Infinity"])
def test_numbers_beyond_double_are_rejected(number: str) -> None:
    text = '{"executor_id":"exe_a1","generation":1,"port":"ok","output":{"items":[1.5,%s]}}'
    with pytest.raises(ValidationError, match="双精度"):
        executor.CompleteRequest.model_validate_json(text % number)
    with pytest.raises(ValidationError, match="双精度"):
        ToolCompleted.model_validate_json(f'{{"call_id":"call_1","result":{number}}}')
    largest = executor.CompleteRequest.model_validate_json(text % "1e308")
    assert largest.output["items"] == [1.5, 1e308]


def test_parent_without_node() -> None:
    parent = ParentRun.model_validate_json('{"run_id":"run_1"}')
    assert parent.to_json() == '{"run_id":"run_1"}'
    with pytest.raises(ValidationError, match="不能是 null"):
        ParentRun.model_validate_json('{"run_id":"run_1","node":null}')


def test_candidate_agent_without_version() -> None:
    text = f'{{"name":"a","hash":"sha256:{"0" * 64}"}}'
    assert RunAgent.model_validate_json(text).to_json() == text
    with pytest.raises(ValidationError, match="不能是 null"):
        RunAgent.model_validate_json(text.replace('"hash"', '"version":null,"hash"'))


def test_time() -> None:
    east = datetime(2026, 1, 5, 16, 0, 0, 120_999, tzinfo=timezone(timedelta(hours=8)))
    assert base.format_time(east) == "2026-01-05T08:00:00.120Z"
    assert base.parse_time("2026-01-05T08:00:00.120Z") == datetime(
        2026, 1, 5, 8, 0, 0, 120_000, tzinfo=UTC
    )
    for text in [
        "2026-01-05T08:00:00Z",
        "2026-02-30T08:00:00.000Z",
        "2026-01-05T08:00:00.000+00:00",
    ]:
        with pytest.raises(ValueError, match=r"时间|day"):
            base.parse_time(text)
    with pytest.raises(ValueError, match="时区"):
        base.format_time(datetime(2026, 1, 5))
