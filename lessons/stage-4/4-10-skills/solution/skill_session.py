"""一次对话里的 Skill：把候选告诉模型，加载正文，记住加载过哪些。"""

# region imports
import json
import re
from collections.abc import Sequence
from html import escape

from chat import ChatMessage
from skill_catalog import USABLE, SkillEntry, use
from skill_loader import Skill, SkillCard, load_skill, read_reference
from skill_tools import JsonObject, define_tool, read_fields, tool_error

# endregion imports


# region describe-catalog
GUIDE = "加载一份 Skill 的操作说明。用户的任务符合下面某一项的描述时，先加载它，再动手做。"


def describe_catalog(cards: Sequence[SkillCard]) -> str:
    """候选目录。描述里的换行压成空格，免得一份描述看起来像好几行候选。"""
    lines = [f"- {card.name}：{' '.join(card.description.split())}" for card in cards]
    return "\n".join([GUIDE, *lines])


# endregion describe-catalog


# region skill-block
def skill_block(skill: Skill) -> str:
    """由程序放进用户消息里的正文。标签让模型分清哪些是操作说明，哪些是用户说的。"""
    rows = [f"  <file>{escape(name)}</file>" for name in skill.references]
    if skill.omitted:
        rows.append(f"  （还有 {skill.omitted} 份没有列出）")
    files = "\n".join(rows)
    return (  # 名称里可以有引号和尖括号，要转义
        f'<skill_content name="{escape(skill.name)}">\n{skill.instructions}\n\n'
        f"<skill_resources>\n{files}\n</skill_resources>\n</skill_content>"
    )


def contains(message: ChatMessage, skill: Skill) -> bool:
    """这条消息里有没有完整的正文。工具结果是 JSON 文本，换行写成了 \\n，中文可能写成 \\u。"""
    content = message.get("content") or ""
    escaped = [json.dumps(skill.instructions, ensure_ascii=flag)[1:-1] for flag in (False, True)]
    return any(text in content for text in (skill.instructions, *escaped))


# endregion skill-block


INSTRUCTIONS = """你是公司内部的办公助手。
- 有合适的 Skill 就先加载它，再照它的操作说明做。没有合适的，直接回答或说明做不到。
- 工具返回 error 时，按说明改正，或者告诉用户没查到。不要编造结果。"""
SYSTEM: ChatMessage = {"role": "system", "content": INSTRUCTIONS}
COMMAND = re.compile(r"/([\w.-]+)(?:[\s，,：:]+(.*))?", re.DOTALL)
RESTORED = "下面的操作说明在这次对话里加载过，仍然有效。历史压缩时移走了，由程序放回来。"


# region split-command
def split_command(text: str, names: Sequence[str]) -> tuple[str, str] | None:
    """「/名称 问题」拆成两段，不是点名就返回 None。名称打错时原样给出来，由 load 报错。"""
    text = text.rstrip()
    for name in sorted(names, key=len, reverse=True):  # 名称里可以有空格，先和已有的比，长的优先
        found = re.fullmatch(rf"/{re.escape(name)}(?:[\s，,：:]+(.*))?", text, re.DOTALL)
        if found:
            return name, found[1] or ""
    typed = COMMAND.fullmatch(text)
    return (typed[1], typed[2] or "") if typed else None


# endregion split-command


class SkillSession:
    # region init
    def __init__(self, entries: Sequence[SkillEntry], loaded: Sequence[Skill] = ()) -> None:
        """entries 是 collect 的结果，开始时定下来，中途不变。loaded 是恢复旧对话时存着的正文。"""
        usable = [entry for entry in entries if entry.status in USABLE]
        self.entries = {entry.name: entry for entry in usable}
        self.listed = [
            entry.card for entry in usable if entry.status == "enabled" and entry.card is not None
        ]
        self.active = {skill.name: skill for skill in loaded if skill.name in self.entries}

    # endregion init

    # region definitions
    def definitions(self) -> list[JsonObject]:
        """随每次请求发给模型的工具。只能点名的，不出现在候选目录里。"""
        tools: list[JsonObject] = []
        if self.listed:
            names: JsonObject = {"type": "string", "enum": [card.name for card in self.listed]}
            tools.append(
                define_tool("activate_skill", describe_catalog(self.listed), {"name": names})
            )
        if self.entries:
            names = {"type": "string", "enum": list(self.entries)}
            file: JsonObject = {
                "type": "string",
                "description": "加载结果的 references 里列出的文件名。",
            }
            tools.append(
                define_tool(
                    "read_reference",
                    "读取一份参考资料。要先加载这份 Skill，并且只在操作说明要求时读。",
                    {"name": names, "file": file},
                )
            )
        return tools

    # endregion definitions

    # region activate
    def load(self, name: str, choices: Sequence[str]) -> Skill:
        """模型激活和用户点名都走这里。choices 是这一次能选的名称。"""
        entry = self.entries.get(name)
        if name not in choices or entry is None:
            raise ValueError(f"没有 {name[:80]!r}，可用的有：{'、'.join(choices) or '无'}")
        skill = use(entry, load_skill)
        self.active[name] = skill
        return skill

    def activate(self, name: str) -> JsonObject:
        if name in self.active:
            return {"skill": name, "note": "已经加载过，照前面的操作说明继续。"}
        skill = self.load(name, [card.name for card in self.listed])
        return {
            "skill": name,
            "instructions": skill.instructions,
            "references": list(skill.references),
            "references_omitted": skill.omitted,
        }

    def read(self, name: str, file: str) -> JsonObject:
        entry = self.entries.get(name)
        if name not in self.active or entry is None:
            raise ValueError("先用 activate_skill 加载这份 Skill，再读它的资料")
        text = use(entry, lambda card: read_reference(card, file))
        return {"skill": name, "file": file, "text": text}

    # endregion activate

    # region execute
    def execute(self, tool: str, arguments: str) -> JsonObject:
        """执行一次工具调用。失败也返回一条结果，不抛异常。"""
        try:
            match tool:
                case "activate_skill":
                    return self.activate(**read_fields(arguments, "name"))
                case "read_reference":
                    return self.read(**read_fields(arguments, "name", "file"))
                case _:
                    return tool_error("unknown_tool", "只有 activate_skill 和 read_reference。")
        except ValueError as error:
            return tool_error("skill_unavailable", str(error))

    # endregion execute

    # region user-message
    def user_message(self, text: str) -> str:
        """用户消息里要写什么。以 /名称 开头时，正文一起放进去，其他的原样返回。"""
        command = split_command(text, list(self.entries))
        if command is None:
            return text
        name, question = command[0], command[1] or "请按这份操作说明开始。"
        if name in self.active:
            return f"（用户点名使用 {name}，操作说明前面已经加载过。）\n\n{question}"
        return f"{skill_block(self.load(name, list(self.entries)))}\n\n{question}"

    # endregion user-message

    # region protects
    def protects(self, message: ChatMessage) -> bool:
        """传给 4.6 的 fit：这条消息里有加载过的正文，压缩时不能清、不能删。"""
        return any(contains(message, skill) for skill in self.active.values())

    # endregion protects

    # region restore
    def restore(self, messages: Sequence[ChatMessage]) -> list[ChatMessage]:
        """最后一道保险：加载过的正文不在这次要发的消息里，就放回来。不改传进来的列表。"""
        lost = [
            skill
            for skill in self.active.values()
            if not any(contains(message, skill) for message in messages)
        ]
        if not lost:
            return list(messages)
        blocks: ChatMessage = {
            "role": "user",
            "content": "\n\n".join([RESTORED, *map(skill_block, lost)]),
        }
        start = 1 if messages and messages[0]["role"] == "system" else 0
        return [*messages[:start], blocks, *messages[start:]]  # 紧跟在系统提示后面

    # endregion restore
