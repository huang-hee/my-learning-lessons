"""把几个来源的 Skill 合成一份清单：哪些能用，哪些不能用，为什么。

设置界面显示整份清单，SkillSession 只用里面能用的。
"""

import hashlib
import json
import logging
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, replace
from pathlib import Path
from typing import Literal

from skill_loader import MAX_REFERENCE, SkillCard, discover, local_file, read_limited
from skill_tools import JsonObject

logger = logging.getLogger(__name__)
MAX_FILES = 500  # 一份 Skill 最多有多少个文件
MAX_BYTES = 20_000_000  # 加起来最多多大


# region types
@dataclass(frozen=True)
class Source:
    """一个存放 Skill 的目录。"""

    name: str  # 显示给用户看，例如「项目」「用户」。编号里要用，不能重复
    root: Path
    trusted: bool = False  # 用户自己放的才写 True。其他来源要逐份确认


type Mode = Literal["auto", "command", "off"]  # 模型可以激活，只能点名，停用
type Approval = Mapping[str, str]  # 确认记录：相对路径 → 当时内容的 sha256
type Status = Literal[
    "enabled",  # 能用，列给模型
    "command_only",  # 能用，不列给模型，只能由用户点名
    "disabled",  # 用户停用了
    "unapproved",  # 还没确认
    "changed",  # 确认之后内容变了
    "shadowed",  # 被同名的盖住
    "broken",  # 用不了
]
USABLE = ("enabled", "command_only")


@dataclass(frozen=True)
class SkillFile:
    path: str  # 相对这份 Skill 的目录
    size: int  # 字节
    sha256: str


@dataclass(frozen=True)
class SkillEntry:
    """清单里的一项。"""

    id: str  # 「来源/目录名」，确认记录用它做键
    source: str
    trusted: bool
    folder: Path
    status: Status
    code: str = ""  # 为什么不能用，给程序判断
    reason: str = ""  # 同一件事，给人看
    card: SkillCard | None = None  # SKILL.md 读不出来时没有
    files: tuple[SkillFile, ...] = ()
    fingerprint: str = ""  # 全部文件合起来的指纹，变了一个字节就不一样
    mode: Mode = "auto"
    mode_from: Literal["default", "header", "user"] = "default"  # 这个用法是谁定的
    changes: tuple[tuple[str, str], ...] = ()  # 和确认时比：（路径，added / removed / modified）
    shadowed_by: str | None = None  # 被哪一项盖住。还没确认的，是确认之后会被谁盖住
    shadows: tuple[str, ...] = ()  # 盖住了哪几项。还没确认的，是确认之后会盖住谁

    @property
    def name(self) -> str:
        return self.card.name if self.card else self.folder.name


# endregion types


class Unusable(ValueError):
    def __init__(self, code: str, reason: str) -> None:
        super().__init__(reason)
        self.code = code


# region fingerprint
def list_files(folder: Path) -> tuple[SkillFile, ...]:
    """目录里的全部文件，隐藏文件、脚本和资料都算。里面有链接就拒绝。"""
    paths = sorted(folder.rglob("*"))
    if any(path.is_symlink() for path in paths):
        raise Unusable("has_symlink", "里面有符号链接，链接指向的内容没法确认")
    if any(not path.is_file() and not path.is_dir() for path in paths):
        raise Unusable("has_special_file", "里面有管道、设备这类特殊文件")
    found = [(path, path.stat().st_size) for path in paths if path.is_file()]
    if len(found) > MAX_FILES or sum(size for _, size in found) > MAX_BYTES:
        raise Unusable("too_large", "文件太多或者太大")
    files = []
    for path, size in found:
        with path.open("rb") as stream:
            digest = hashlib.file_digest(stream, "sha256").hexdigest()
        files.append(SkillFile(path.relative_to(folder).as_posix(), size, digest))
    return tuple(files)


def fingerprint(files: Sequence[SkillFile]) -> str:
    """文件名和内容都算进去：改名、增加、删除、改内容，指纹都会变。"""
    rows = [[file.path, file.sha256] for file in files]
    return hashlib.sha256(json.dumps(rows).encode()).hexdigest()


# endregion fingerprint


# region collect
def collect(
    sources: Sequence[Source],
    *,
    approved: Mapping[str, Approval] | None = None,
    modes: Mapping[str, Mode] | None = None,
    strict: bool = False,
) -> list[SkillEntry]:
    """扫描全部来源，排在前面的优先。

    approved 是 id → approve 返回的记录。modes 的键可以是 id，也可以是名称。
    """
    names = [source.name for source in sources]
    if repeated := {name for name in names if names.count(name) > 1}:
        raise ValueError(f"来源重名：{'、'.join(sorted(repeated))}。编号会分不清，请换个名字")
    entries: list[SkillEntry] = []
    for source in sources:
        scan = discover(source.root, strict=strict)
        for name, reason in scan.problems.items():
            entry = SkillEntry(
                f"{source.name}/{name}", source.name, source.trusted, source.root / name, "broken"
            )
            entries.append(replace(entry, code="invalid_skill", reason=reason))
        entries += [check(source, card, approved or {}, modes or {}) for card in scan.cards]
    entries = settle_names(entries)
    for entry in entries:
        if entry.status in ("broken", "changed", "shadowed"):
            logger.warning("没有启用 %s：%s", entry.id, entry.reason)
    return entries


# endregion collect


# region check
def check(
    source: Source, card: SkillCard, approved: Mapping[str, Approval], modes: Mapping[str, Mode]
) -> SkillEntry:
    """决定一份 Skill 的状态。先看能不能信，再看用法。重名在 settle_names 里处理。"""
    key = f"{source.name}/{card.folder.name}"
    entry = SkillEntry(key, source.name, source.trusted, card.folder, "enabled", card=card)
    try:
        files = list_files(card.folder)
    except Unusable as error:
        return replace(entry, status="broken", code=error.code, reason=str(error))
    except OSError:
        return replace(entry, status="broken", code="unreadable", reason="文件读不出来")

    mode, mode_from = choose_mode(key, card, modes)
    entry = replace(
        entry, files=files, fingerprint=fingerprint(files), mode=mode, mode_from=mode_from
    )
    record = approved.get(key)
    if not source.trusted and not isinstance(record, Mapping):  # 没有记录，或者记录坏了
        return replace(entry, status="unapproved", code="not_approved", reason="还没确认")
    if not source.trusted and (changes := compare(record or {}, files)):
        reason = "确认之后内容变了"
        return replace(
            entry, status="changed", code="content_changed", reason=reason, changes=changes
        )
    if mode == "off":
        return replace(entry, status="disabled", code="turned_off", reason="已停用")
    return replace(entry, status="command_only") if mode == "command" else entry


# endregion check


def choose_mode(
    key: str, card: SkillCard, modes: Mapping[str, Mode]
) -> tuple[Mode, Literal["default", "header", "user"]]:
    """用户的设置优先，其次是头部的 disable-model-invocation，都没有就让模型自己选。"""
    chosen = modes.get(key, modes.get(card.name))
    if chosen is not None:
        if chosen not in ("auto", "command", "off"):
            raise ValueError(f"{key} 的用法写错了：{chosen!r}")
        return chosen, "user"
    # 写了这个字段又不是 false，就当作不许模型激活。拿不准时，宁可少给模型一份
    if card.extra.get("disable-model-invocation", "false").strip().lower() != "false":
        return "command", "header"
    return "auto", "default"


def compare(before: Approval, files: Sequence[SkillFile]) -> tuple[tuple[str, str], ...]:
    """和确认时的记录比，哪些文件变了。"""
    now = {file.path: file.sha256 for file in files}
    kinds = {
        path: "added" if path not in before else "removed" if path not in now else "modified"
        for path in sorted({*before, *now})
        if before.get(path) != now.get(path)
    }
    return tuple(kinds.items())


# region settle-names
def settle_names(entries: Sequence[SkillEntry]) -> list[SkillEntry]:
    """同名时排在前面的优先。没确认的和停用的不占名称。"""

    def same(name: str, others: Sequence[SkillEntry]) -> tuple[str, ...]:
        return tuple(other.id for other in others if other.name == name and other.status in USABLE)

    settled = []
    for index, entry in enumerate(entries):
        if entry.status in (*USABLE, "unapproved", "changed") and entry.mode != "off":
            before, after = (
                same(entry.name, entries[:index]),
                same(entry.name, entries[index + 1 :]),
            )
            if not before:
                entry = replace(entry, shadows=after)
            elif entry.status in USABLE:
                reason = f"被同名的 {before[0]} 盖住了"
                entry = replace(entry, status="shadowed", code="name_taken", reason=reason)
            entry = replace(entry, shadowed_by=before[0] if before else None)
        settled.append(entry)
    return settled


# endregion settle-names


# region verify
def verify(entry: SkillEntry, folder: Path | None = None) -> None:
    """要交给模型或者要执行之前，再核对一遍。和列出时不一样就抛 ValueError。

    folder 用来核对复制出来的一份，不传就核对原来的目录。
    """
    try:
        files = list_files(folder or entry.folder)
    except OSError as error:
        raise unreadable(entry, error) from None
    if not entry.files or fingerprint(files) != entry.fingerprint:
        raise ValueError(f"{entry.name} 的内容在列出之后变了，需要用户重新确认")


# endregion verify


def unreadable(entry: SkillEntry, error: OSError) -> ValueError:
    """系统的报错带着本机路径，只写日志。给外面看的换成「来源/目录名/相对路径」。"""
    logger.warning("读取 %s 失败", entry.id, exc_info=error)
    try:
        inside = "/" + Path(error.filename).relative_to(entry.folder).as_posix()
    except (TypeError, ValueError):  # 没有文件名，或者不在这个目录里
        inside = ""
    return ValueError(f"{entry.id}{inside} 读不出来")


# region use
def use[T](entry: SkillEntry, action: Callable[[SkillCard], T], *, preview: bool = False) -> T:
    """要用 Skill 里的内容，都从这里走。不能用、读不出来、内容变了，都抛 ValueError。

    preview 只用于确认之前给用户看，内容不能交给模型，也不能执行。
    """
    allowed = entry.status != "broken" if preview else entry.status in USABLE
    if not allowed or entry.card is None:
        raise ValueError(f"{entry.name} 现在不能用：{entry.reason or entry.status}")
    try:
        result = action(entry.card)
    except OSError as error:
        raise unreadable(entry, error) from None
    verify(entry)  # 先读再核对，通过了才把读到的交出去
    return result


# endregion use


# region approve
def approve(entry: SkillEntry, seen: str) -> dict[str, str]:
    """用户点了确认。seen 是他看到的那个指纹，对得上才返回要存下来的记录。"""
    if seen != entry.fingerprint:
        raise ValueError(f"{entry.name} 在你看过之后又变了，请重新看一遍")
    verify(entry)
    return {file.path: file.sha256 for file in entry.files}


# endregion approve


# region read-file
def read_file(entries: Sequence[SkillEntry], entry_id: str, path: str) -> str:
    """确认之前给用户看一份文件的内容。只能读清单里列出的，太大的、不是文字的抛 ValueError。"""
    entry = next((entry for entry in entries if entry.id == entry_id), None)
    if entry is None or path not in [file.path for file in entry.files]:
        raise ValueError("清单里没有这个文件")

    def read(card: SkillCard) -> str:
        with local_file(card.folder, path).open(encoding="utf-8") as stream:
            return read_limited(stream, MAX_REFERENCE)

    return use(entry, read, preview=True)


# endregion read-file


# region public-view
def public_view(entry: SkillEntry) -> JsonObject:
    """设置界面要的数据，可以直接转成 JSON。不带本机路径，也不带文件内容。"""
    card = entry.card
    return {
        "id": entry.id,
        "name": entry.name,
        "description": card.description if card else "",
        "source": entry.source,
        "folder": entry.folder.name,
        "trusted": entry.trusted,
        "status": entry.status,
        "code": entry.code,
        "reason": entry.reason,
        "mode": entry.mode,
        "mode_from": entry.mode_from,
        "shadowed_by": entry.shadowed_by,
        "shadows": list(entry.shadows),
        "warnings": list(card.warnings) if card else [],
        "fingerprint": entry.fingerprint,
        "files": [{"path": file.path, "size": file.size} for file in entry.files],
        "changes": [{"path": path, "change": change} for path, change in entry.changes],
        "extra": dict(card.extra) if card else {},
    }


# endregion public-view
