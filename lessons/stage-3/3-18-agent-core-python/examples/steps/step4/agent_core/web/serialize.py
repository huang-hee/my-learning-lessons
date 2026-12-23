from agent_core.store.events import RunEvent
from agent_core.store.messages import Message
from agent_core.store.notes import Note
from agent_core.store.outcomes import run_error_json
from agent_core.store.runs import Run

# 内部的数据类不直接交给 JSON 编码：字段名、要不要输出某个字段都由这里按规格决定，
# 内部加字段（如 owner、request_hash）不会悄悄出现在响应里。


def run_json(run: Run) -> dict[str, object]:
    return {
        "id": run.id,
        "session_id": run.session_id,
        "status": run.status,
        "input": run.input,
        "output": run.output,
        "error": None if run.error is None else run_error_json(run.error),
        "last_seq": run.last_seq,
        "steps": run.steps,
        "created_at": run.created_at,
        "updated_at": run.updated_at,
        "ended_at": run.ended_at,
    }


def message_json(message: Message) -> dict[str, object]:
    body: dict[str, object] = {
        "id": message.id,
        "run_id": message.run_id,
        "role": message.role,
        "content": message.content,
        "created_at": message.created_at,
    }
    # 只有 tool 消息带这两个字段，其他角色连 null 都不输出
    if message.tool_call_id is not None:
        body["tool_call_id"] = message.tool_call_id
    if message.tool_name is not None:
        body["tool_name"] = message.tool_name
    return body


def note_json(note: Note) -> dict[str, object]:
    return {
        "id": note.id,
        "run_id": note.run_id,
        "title": note.title,
        "content": note.content,
        "created_at": note.created_at,
    }


def event_json(event: RunEvent) -> dict[str, object]:
    return {
        "seq": event.seq,
        "run_id": event.run_id,
        "type": event.type,
        "at": event.created_at,
        "data": event.data,
    }
