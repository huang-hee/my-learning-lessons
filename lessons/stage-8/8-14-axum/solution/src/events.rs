use async_stream::stream;
use axum::{
    extract::{Path, State, rejection::PathRejection},
    response::{
        IntoResponse, Response,
        sse::{Event, Sse},
    },
};
use serde_json::{Value, json};

use crate::{
    error::ApiError,
    fixture::{AppState, POLICIES},
};

pub async fn events(
    run_id: Result<Path<String>, PathRejection>,
    State(state): State<AppState>,
) -> Result<Response, ApiError> {
    let Path(run_id) = run_id?;
    let policy = POLICIES
        .into_iter()
        .find(|policy| policy.run_id == run_id)
        .ok_or(ApiError::NotFound)?;
    // 响应头还没发出，打不开来源仍能返回 500。
    let mut passages = (state.source)(policy)?;
    let stream = stream! {
        let message_id = format!("msg_{run_id}");
        let mut seq = 1;
        let mut output = String::new();
        yield event(&run_id, seq, "run.started", json!({}));

        while let Some(delta) = passages.recv().await {
            if delta.is_empty() {
                continue;
            }
            output.push_str(&delta);
            seq += 1;
            yield event(&run_id, seq, "message.delta", json!({
                "message_id": message_id, "delta": delta,
            }));
        }

        if !output.is_empty() {
            seq += 1;
            yield event(&run_id, seq, "message.completed", json!({
                "message_id": message_id, "content": output,
            }));
        }
        seq += 1;
        yield event(&run_id, seq, "run.completed", json!({ "output": output }));
    };
    Ok(Sse::new(stream).into_response())
}

fn event(run_id: &str, seq: u64, kind: &str, data: Value) -> Result<Event, axum::Error> {
    Event::default()
        .id(seq.to_string())
        .event(kind)
        .json_data(json!({
            "seq": seq,
            "run_id": run_id,
            "type": kind,
            "at": "2026-01-01T00:00:00.000Z",
            "data": data,
        }))
}
