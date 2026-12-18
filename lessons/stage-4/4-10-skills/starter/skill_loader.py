import re
from dataclasses import dataclass
from pathlib import Path
from typing import TextIO

import yaml

NAME = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*")


# region skill-card
@dataclass(frozen=True)
class SkillCard:
    name: str
    description: str


# endregion skill-card


# region read-frontmatter
def read_frontmatter(stream: TextIO) -> object:
    """读取 YAML 头部，让 stream 停在正文开始处。"""
    if stream.readline().rstrip("\n") != "---":
        raise ValueError("SKILL.md 缺少 YAML 开始分隔线")
    lines: list[str] = []
    for line in stream:
        if line.rstrip("\n") == "---":
            return yaml.safe_load("".join(lines))
        lines.append(line)
    raise ValueError("SKILL.md 缺少 YAML 结束分隔线")


# endregion read-frontmatter


def skill_dir(root: Path, name: str) -> Path:
    """定位 skills 的直属目录。技能目录的别名和外部路径都不接受。"""
    if len(name) > 64 or not NAME.fullmatch(name):
        raise ValueError("Skill 名称必须是一个合法的目录名")
    folder = root.resolve() / name
    if not folder.is_dir() or folder.resolve() != folder:
        raise ValueError("找不到这个 Skill 目录")
    return folder


# region safe-file
def local_file(base: Path, relative: Path) -> Path:
    """解析符号链接后检查文件仍在指定目录内。"""
    try:
        path = (base / relative).resolve(strict=True)
    except (OSError, RuntimeError) as error:
        raise ValueError("无法定位要读取的文件") from error
    if not path.is_relative_to(base) or not path.is_file():
        raise ValueError("文件不在允许的目录内或不存在")
    return path


# endregion safe-file


def read_card(stream: TextIO, folder_name: str) -> SkillCard:
    """从 YAML 头部取得候选项。"""
    raise ValueError("还未读取候选描述")


def discover(root: Path) -> list[SkillCard]:
    """列出这次运行能选的 Skill。"""
    return []


def activate(root: Path, name: str) -> str | None:
    """只取选中项的操作说明。"""
    return None


def read_reference(root: Path, name: str, filename: str) -> str:
    """读取选中项 references 目录中的一份 Markdown 文件。"""
    raise ValueError("还未开放参考资料")
