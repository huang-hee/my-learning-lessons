from typing import Annotated

from pydantic import Field

from agent_core.clock import now
from agent_core.ids import new_id
from agent_core.store.notes import Note, insert_note
from agent_core.tools.base import Tool, ToolArguments, ToolContext


class SaveNoteArguments(ToolArguments):
    """保存一条笔记，执行前需要用户确认"""

    title: Annotated[str, Field(min_length=1, max_length=100)]
    content: Annotated[str, Field(min_length=1, max_length=2000)]


class SaveNote(Tool[SaveNoteArguments]):
    name = "save_note"
    description = "保存一条笔记，执行前需要用户确认"
    # 会产生持久化的副作用，必须先让用户确认
    needs_approval = True
    arguments = SaveNoteArguments

    async def run(self, args: SaveNoteArguments, context: ToolContext) -> dict[str, object]:
        note_id = new_id("note")
        insert_note(
            context.db,
            Note(
                id=note_id,
                owner=context.owner,
                run_id=context.run_id,
                title=args.title,
                content=args.content,
                created_at=now(),
            ),
        )
        return {"note_id": note_id}
