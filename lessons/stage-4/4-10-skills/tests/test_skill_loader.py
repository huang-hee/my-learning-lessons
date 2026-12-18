import builtins
import codecs
import io
import os
import sys
from collections.abc import Callable
from functools import partial
from pathlib import Path
from types import ModuleType
from typing import Any, cast

import pytest
from lesson_kit import assert_equal, assert_raises, call_within, import_target

BODY = "# 费用制度\n\n按条件查询。\n\n---\n\n条款见参考资料。"
REFERENCE = "# 差旅规则\n\n票据类型：餐饮。\n"
EXPENSE_SKILL = Path("skills/expense-lookup/SKILL.md")
SUMMARY_SKILL = Path("skills/fee-summary/SKILL.md")


def write(path: Path, content: str) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(content, encoding="utf-8")
    return path


@pytest.fixture
def skills(tmp_path: Path) -> Path:
    root = tmp_path / "skills"
    write(
        root / "expense-lookup/SKILL.md",
        "---\n"
        "name: expense-lookup\n"
        "description: >-\n"
        "  查询费用制度。\n"
        "  提及差旅凭证时使用。\n"
        f"---\n\n{BODY}\n",
    )
    write(
        root / "fee-summary/SKILL.md",
        '---\nname: fee-summary\ndescription: "汇总：凭证金额"\n---\n# 合计\n',
    )
    write(root / "expense-lookup/references/policy.md", REFERENCE)
    return root


def test_discover_metadata(loader: ModuleType, skills: Path) -> None:
    """候选目录返回有效 Skill 的名称和描述"""
    cards = call_within(lambda: loader.discover(skills), seconds=2)
    assert_equal(
        "读取各 SKILL.md 的 YAML 头部，折叠描述的两行并保留引号内的冒号",
        expected={
            "expense-lookup": "查询费用制度。 提及差旅凭证时使用。",
            "fee-summary": "汇总：凭证金额",
        },
        actual={item.name: item.description for item in cards},
    )


def test_discover_ignores_invalid(loader: ModuleType, skills: Path) -> None:
    """跳过无效的 Skill，同时保留可用候选"""
    invalid = {
        "bad-yaml": "name: [未关闭的列表\ndescription: 查询",
        "bad-type": "name: bad-type\ndescription: [查询，答疑]",
        "empty": "name: empty\ndescription: '   '",
        "mismatch": "name: another-name\ndescription: 查询",
        "no-description": "name: no-description",
        "long": f"name: long\ndescription: {'查' * 1025}",
        "bad--name": "name: bad--name\ndescription: 查询",
        "Uppercase": "name: Uppercase\ndescription: 查询",
        f"a{'0' * 64}": f"name: a{'0' * 64}\ndescription: 查询",
    }
    for folder, fields in invalid.items():
        write(skills / folder / "SKILL.md", f"---\n{fields}\n---\n# 操作说明")
    write(skills / "unclosed/SKILL.md", "---\nname: unclosed\ndescription: 查询\n")
    write(skills / "no-skill/readme.md", "这里没有 SKILL.md")
    (skills / "foreign").symlink_to(
        write(
            skills.parent / "foreign/SKILL.md",
            "---\nname: foreign\ndescription: 汇总\n---\n外部正文",
        ).parent,
        target_is_directory=True,
    )
    cards = call_within(lambda: loader.discover(skills), seconds=2)
    assert_equal(
        "请逐项验证必填字段，只在指定目录内发现候选",
        expected=["expense-lookup", "fee-summary"],
        actual=sorted(item.name for item in cards),
    )


def test_activate_body(loader: ModuleType, skills: Path) -> None:
    """激活候选时返回完整正文，省去 YAML 头部"""
    body = call_within(lambda: loader.activate(skills, "expense-lookup"), seconds=2)
    assert_equal(
        "从 YAML 结束分隔线之后读取正文，正文内部的横线仍保留",
        expected=BODY,
        actual=body.strip() if isinstance(body, str) else body,
    )


@pytest.fixture
def opened_files(skills: Path, monkeypatch: pytest.MonkeyPatch) -> set[Path]:
    return observe_opens(skills, monkeypatch)


class ObservedSkill:
    def __init__(self, stream: Any, on_body_read: Callable[[], None]) -> None:
        self.stream = stream
        self.on_body_read = on_body_read

    def __enter__(self) -> "ObservedSkill":
        self.stream.__enter__()
        return self

    def __exit__(self, *args: Any) -> None:
        self.stream.__exit__(*args)

    def __iter__(self) -> "ObservedSkill":
        return self

    def __next__(self) -> str | bytes:
        return self.observe(cast(str | bytes, next(self.stream)))

    def __getattr__(self, name: str) -> Any:
        method = getattr(self.stream, name)
        if name in {"read", "read1", "readline"}:
            return lambda *args, **kwargs: self.observe(method(*args, **kwargs))
        if name == "readlines":
            return lambda *args, **kwargs: [self.observe(line) for line in method(*args, **kwargs)]
        return method

    def observe[T: str | bytes](self, content: T) -> T:
        # 两个夹具的正文都以 # 开头，头部不含 #。只检查读取返回给调用方的内容。
        found_heading = b"#" in content if isinstance(content, bytes) else "#" in content
        if found_heading:
            self.on_body_read()
        return content


def observe_decoded_streams(monkeypatch: pytest.MonkeyPatch) -> None:
    get_reader = codecs.getreader

    def wrap_decoder[T](decoder: Callable[..., T]) -> Callable[..., T]:
        def decode(stream: Any, *args: Any, **kwargs: Any) -> T:
            if isinstance(stream, ObservedSkill):
                # 解码时只观察交给调用方的文本，让底层流正常预取。
                decoded = decoder(stream.stream, *args, **kwargs)
                return cast(T, ObservedSkill(decoded, stream.on_body_read))
            return decoder(stream, *args, **kwargs)

        return decode

    wrap_text = wrap_decoder(io.TextIOWrapper)

    def text_wrapper(buffer: Any, *args: Any, **kwargs: Any) -> Any:
        return wrap_text(buffer, *args, **kwargs)

    def reader(encoding: str) -> Callable[..., Any]:
        return wrap_decoder(get_reader(encoding))

    monkeypatch.setattr(io, "TextIOWrapper", text_wrapper)
    monkeypatch.setattr(codecs, "getreader", reader)


def observe_opens(
    skills: Path, monkeypatch: pytest.MonkeyPatch, body_reads: set[Path] | None = None
) -> set[Path]:
    base = skills.parent.resolve()
    opened: set[Path] = set()

    def observe[T](opener: Callable[..., T]) -> Callable[..., T]:
        def record(file: Any, *args: Any, **kwargs: Any) -> T:
            if isinstance(file, (str, bytes, os.PathLike)):
                resolved = Path(os.fsdecode(file)).resolve()
                if resolved.is_relative_to(base):
                    path = resolved.relative_to(base)
                    opened.add(path)
                    if body_reads is not None and path in {EXPENSE_SKILL, SUMMARY_SKILL}:
                        stream = opener(file, *args, **kwargs)
                        return cast(T, ObservedSkill(stream, partial(body_reads.add, path)))
            return opener(file, *args, **kwargs)

        return record

    monkeypatch.setattr(builtins, "open", observe(builtins.open))
    monkeypatch.setattr(io, "open", observe(io.open))
    return opened


def test_loading_stages(loader: ModuleType, skills: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """发现只读候选头部，激活只读选中项的 SKILL.md"""
    body_reads: set[Path] = set()
    opened_files = observe_opens(skills, monkeypatch, body_reads)
    observe_decoded_streams(monkeypatch)
    # 在导入前安装观察器，让模块顶层的 from ... import ... 也拿到同一个入口。
    monkeypatch.delitem(sys.modules, loader.__name__)
    observed_loader = import_target(loader.__name__)
    opened_files.clear()
    body_reads.clear()

    call_within(lambda: observed_loader.discover(skills), seconds=2)
    assert_equal(
        "发现只打开 SKILL.md，参考资料应留到真正需要时读取",
        expected={EXPENSE_SKILL, SUMMARY_SKILL},
        actual=opened_files,
    )
    assert_equal(
        "发现只读到 YAML 的结束分隔线，正文留到激活阶段",
        expected=[],
        actual=sorted(body_reads),
    )

    opened_files.clear()
    call_within(lambda: observed_loader.activate(skills, "expense-lookup"), seconds=2)
    assert_equal(
        "激活只打开选中项的 SKILL.md，按需读取阶段再打开它的参考资料",
        expected={EXPENSE_SKILL},
        actual=opened_files,
    )


def test_unknown_candidate(loader: ModuleType, skills: Path) -> None:
    """未知或无效的候选无法激活"""
    write(skills / "invalid/SKILL.md", "---\nname: invalid\n---\n说明")
    other = write(skills.parent / "outside/SKILL.md", "---\nname: outside\n---\n说明")
    (skills / "outside").symlink_to(other.parent, target_is_directory=True)
    for name in ("missing", "invalid", "outside", "../outside"):
        assert_equal(
            f"候选 {name} 不可用时，以 None 表示未激活",
            expected=None,
            actual=call_within(partial(loader.activate, skills, name), seconds=2),
        )


def test_read_selected_reference(loader: ModuleType, skills: Path, opened_files: set[Path]) -> None:
    """按文件名读取指定 Skill 的一份参考资料"""
    write(skills / "fee-summary/references/policy.md", "另一项的参考资料")
    write(skills / "expense-lookup/references/unused.md", "这次不需要的参考资料")
    opened_files.clear()
    content = call_within(
        lambda: loader.read_reference(skills, "expense-lookup", "policy.md"),
        seconds=2,
    )
    assert_equal(
        "按候选名称确定目录，读取指定文件并保留内容",
        expected=REFERENCE,
        actual=content,
    )
    assert_equal(
        "读取一份资料时无需读取同 Skill 的其他参考文件",
        expected={Path("skills/expense-lookup/references/policy.md")},
        actual={path for path in opened_files if "references" in path.parts},
    )


def test_reference_stays_in_scope(
    loader: ModuleType, skills: Path, opened_files: set[Path]
) -> None:
    """拒绝读取指定 Skill 的 references 目录之外的文件"""
    outside = write(skills.parent / "outside.md", "目录外的虚构文本")
    (skills / "expense-lookup/references/alias.md").symlink_to(outside)
    (skills / "expense-lookup/references/cycle.md").symlink_to("cycle.md")
    (skills / "fee-summary/references").symlink_to(outside.parent, target_is_directory=True)
    opened_files.clear()
    for name, filename in (
        ("expense-lookup", "../SKILL.md"),
        ("expense-lookup", str(outside)),
        ("expense-lookup", "alias.md"),
        ("expense-lookup", "cycle.md"),
        ("fee-summary", "outside.md"),
    ):
        assert_raises(
            ValueError,
            partial(loader.read_reference, skills, name, filename),
            note=f"请求 {name} 的 {filename} 超出参考资料的读取范围",
            seconds=2,
        )

    assert_equal(
        "拒绝前也不能打开目录之外的目标",
        expected=False,
        actual=Path("outside.md") in opened_files,
    )
