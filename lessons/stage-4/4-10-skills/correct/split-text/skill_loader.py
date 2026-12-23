"""从磁盘读 Skill：列出一个目录里有哪些，加载一份的正文，读取一份资料。"""

# region imports
import os
import re
from collections.abc import Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import TextIO

import yaml

# endregion imports

SPEC_NAME = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*")  # 规范允许的名称
# 三个上限都按字数算，超过就不加载。只给一半的操作说明，比不给更糟
MAX_HEADER = 20_000
MAX_BODY = 100_000
MAX_REFERENCE = 100_000
MAX_LISTED = 50  # 资料清单最多列几个
MAX_FIXES = 10  # 头部最多修几行


# region types
@dataclass(frozen=True)
class SkillCard:
    """第一层：给模型挑选用的。"""

    name: str
    description: str
    folder: Path  # 放在哪里，后面读文件只认它
    warnings: tuple[str, ...] = ()  # 有小毛病，但还能用
    extra: Mapping[str, str] = field(default_factory=dict)  # 头部的其他字段，给界面看


@dataclass(frozen=True)
class Skill:
    """第二层：选中之后才加载。"""

    name: str
    instructions: str  # 头部之后的全部正文
    references: tuple[str, ...]  # references 目录里有哪些文件，只有文件名
    omitted: int = 0  # 资料太多时，还有几份没有列出来


@dataclass
class Scan:
    """扫描一个目录的结果。"""

    cards: list[SkillCard] = field(default_factory=list)
    problems: dict[str, str] = field(default_factory=dict)  # 目录名 → 为什么不能用


# endregion types


# region read-header
def read_header(stream: TextIO) -> str:
    """取出两行 --- 之间的头部，让 stream 停在正文开始处。"""
    if stream.readline(MAX_HEADER).rstrip() != "---":
        raise ValueError("第一行不是 ---")
    header = ""
    while (line := stream.readline(MAX_HEADER)).rstrip() != "---":
        header += line
        if not line or len(header) > MAX_HEADER:
            raise ValueError("头部没有用 --- 结束，或者太长")
    return header


# endregion read-header


# region fix-header
def quote_line(header: str, error: Exception) -> str | None:
    """只给出错的那一行补引号。那一行不是「字段: 带冒号的文字」时返回 None，表示修不了。"""
    mark = getattr(error, "problem_mark", None)
    lines = header.splitlines()
    if mark is None or mark.line >= len(lines):
        return None
    found = re.fullmatch(
        r"([\w-]+):[ \t]+(?![\"'\[{>|&*!])(.*:(?:[ \t].*)?)", lines[mark.line].rstrip()
    )
    if found is None:
        return None
    value = found[2].replace("'", "''")
    lines[mark.line] = f"{found[1]}: '{value}'"
    return "\n".join(lines)


def check_keys(header: str, fields: object) -> None:
    """修过的头部要对一遍：原来一行一行能看到的字段，解析之后一个不能少，也不能多。"""
    rows = (re.match(r"([\"']?)([^\s#\"':][^\"':]*?)\1\s*:(?!\S)", x) for x in header.splitlines())
    seen = {row[2] for row in rows if row}
    parsed = {str(key) for key in fields} if isinstance(fields, dict) else set()
    if seen != parsed:
        raise ValueError(f"补上引号之后，这些字段对不上：{'、'.join(sorted(seen ^ parsed))[:200]}")


# endregion fix-header


# region name-problem
def name_problem(name: object) -> str | None:
    """默认模式下名称的底线。它要当编号用，会出现在工具定义、标签和 /名称 里。"""
    if name is None:
        return "没有 name"
    if not isinstance(name, str) or not name.strip():
        return "name 要是一段文字，全是数字时加上引号"
    if not name.isprintable() or any(part in name for part in ("/", "\\", "..")):
        return "name 里不能有换行等看不见的字符，也不能有斜杠和两个连着的点"
    return None


# endregion name-problem


# region safe-file
def local_file(base: Path, relative: str) -> Path:
    """先解析符号链接，再检查真实位置还在不在 base 里。"""
    try:
        path = (base / relative).resolve(strict=True)
    except (OSError, RuntimeError, ValueError) as error:
        raise ValueError(f"找不到文件 {relative[:80]!r}") from error
    if not path.is_relative_to(base) or not path.is_file():
        raise ValueError(f"{relative[:80]!r} 不在允许的目录里")
    return path


def read_limited(stream: TextIO, limit: int) -> str:
    """最多读 limit 个字。超过就拒绝，不截断。"""
    try:
        text = stream.read(limit + 1)
    except UnicodeDecodeError:
        raise ValueError("文件不是 UTF-8 编码") from None
    if len(text) > limit:
        raise ValueError(f"超过 {limit} 个字，请拆小")
    return text


# endregion safe-file


# region open-skill
def open_skill(folder: Path) -> TextIO:
    """打开一份 SKILL.md。utf-8-sig 会去掉 Windows 记事本加在开头的标记。"""
    if folder.resolve() != folder:
        raise ValueError("这个目录是指向别处的链接")
    return local_file(folder, "SKILL.md").open(encoding="utf-8-sig")


def reference_dir(folder: Path) -> Path | None:
    """references 目录。没有，或者它其实是指向别处的链接，都当作没有。"""
    path = folder / "references"
    return path if path.is_dir() and path.resolve() == path else None


def other_fields(fields: Mapping[object, object]) -> dict[str, str]:
    """name、description 以外的字段，给界面看。列表这类复杂的值只留一句提示。"""
    metadata = fields.get("metadata")
    nested = metadata.items() if isinstance(metadata, dict) else ()
    pairs = [*fields.items(), *((f"metadata.{key}", value) for key, value in nested)]
    return {
        str(key)[:100]: str(value)[:500] if isinstance(value, str | int | float) else "（不是文字）"
        for key, value in pairs
        if key not in ("name", "description", "metadata")
    }


# endregion open-skill


# region parse-header
def parse_header(header: str, strict: bool) -> tuple[object, list[str]]:
    lines, notes = header.splitlines(), []
    while True:
        try:
            fields = yaml.safe_load("\n".join(lines))
            break
        except yaml.MarkedYAMLError as error:
            number = error.problem_mark.line if error.problem_mark else len(lines)
        except (yaml.YAMLError, ValueError, RecursionError):
            raise ValueError("头部写坏了") from None
        # 把出错的这一行改成块文本，再试一次
        key, colon, value = (lines[number] if number < len(lines) else "").partition(": ")
        plain = key.replace("-", "").isalnum() and value[:1] not in "[{'\"|>"
        if strict or not colon or not plain or len(notes) > 5:
            raise ValueError("头部写坏了")
        lines[number : number + 1] = [f"{key}: |-", f"  {value}"]
        notes.append(f"第 {number + 1} 行的冒号没加引号")
    if notes:
        check_keys(header, fields)
    return fields, notes


# endregion parse-header


# region read-card
def read_card(stream: TextIO, folder: Path, *, strict: bool = False) -> SkillCard:
    """从头部取出名称和描述。不能用时抛 ValueError，小毛病记成警告。"""
    fields, warnings = parse_header(read_header(stream), strict)
    if not isinstance(fields, dict):
        raise ValueError("头部要写成「字段: 值」的形式")

    name, description = fields.get("name"), fields.get("description")
    if not isinstance(description, str) or not description.strip():
        raise ValueError("没有 description，模型不知道什么时候用它")
    if problem := name_problem(name):
        raise ValueError(problem)

    name = str(name).strip()
    if name != folder.name:
        warnings.append(f"name 是 {name}，和目录名 {folder.name} 不一致")
    if len(name) > 64 or not SPEC_NAME.fullmatch(name):
        warnings.append("name 不符合规范：最多 64 个小写字母、数字和连字符")
    if len(description) > 1024:
        warnings.append("description 超过 1024 个字符，只用了前面的部分")
    if strict and warnings:
        raise ValueError("；".join(warnings))
    return SkillCard(
        name, description.strip()[:1024], folder, tuple(warnings), other_fields(fields)
    )


# endregion read-card


# region discover
def discover(root: Path, *, strict: bool = False) -> Scan:
    cards, problems = [], {}
    for path in sorted(root.resolve().glob("*/SKILL.md")):
        card = try_card(path.parent, strict)
        if isinstance(card, str):
            problems[path.parent.name] = card
        else:
            cards.append(card)
    return Scan(cards, problems)


def try_card(folder: Path, strict: bool) -> SkillCard | str:
    try:
        with open_skill(folder) as stream:
            return read_card(stream, folder, strict=strict)
    except Exception as error:
        return f"用不了：{error}"


# endregion discover


# region load-skill
def load_skill(card: SkillCard) -> Skill:
    """加载选中的一份：完整正文，加上资料的文件名。用不了时抛 ValueError。"""
    with open_skill(card.folder) as stream:
        read_header(stream)
        instructions = read_limited(stream, MAX_BODY).strip()
    if not instructions:
        raise ValueError("正文是空的")
    folder = reference_dir(card.folder)
    paths = sorted(folder.glob("*.md")) if folder else []
    files = [path.name for path in paths if path.is_file() and not path.is_symlink()]
    listed = tuple(files[:MAX_LISTED])
    return Skill(card.name, instructions, listed, len(files) - len(listed))


# endregion load-skill


# region read-reference
def read_reference(card: SkillCard, filename: str) -> str:
    folder = os.path.join(os.path.realpath(card.folder), "references")
    path = os.path.realpath(os.path.join(folder, filename))
    if os.path.commonpath([folder, path]) != folder or not os.path.isfile(path):
        raise ValueError("这份资料不能读")
    if os.path.getsize(path) > 4 * MAX_REFERENCE:
        raise ValueError("这份资料太大")
    with open(path, encoding="utf-8") as file:
        return file.read()


# endregion read-reference
