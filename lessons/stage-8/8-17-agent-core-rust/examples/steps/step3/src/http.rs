use std::{collections::HashMap, convert::Infallible, time::Duration};

use axum::{
    Json, Router,
    body::Body,
    extract::{
        Extension, FromRequestParts, Path, Query, Request, State, path::ErrorKind,
        rejection::PathRejection,
    },
    http::{HeaderMap, Method, StatusCode, header, request::Parts},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use futures_util::StreamExt;
use serde::de::DeserializeOwned;
use serde_json::{Map, Value, json};
use tokio::time::{Instant, sleep_until};

use crate::{
    config::parse_integer,
    db::{self, CreateRun},
    domain::{Problem, Result, sha256},
    runner::App,
};

const BODY_LIMIT: usize = 1024 * 1024;
/// 超限后最多再读掉这么多：请求体没读完就关闭连接，客户端看到的是连接被重置，收不到 400。
const DISCARD_LIMIT: usize = 8 * 1024 * 1024;

#[derive(Clone)]
struct Owner(String);

struct IdPath<T>(T);

impl<T, S> FromRequestParts<S> for IdPath<T>
where
    T: DeserializeOwned + Send,
    S: Send + Sync,
{
    type Rejection = Problem;

    async fn from_request_parts(parts: &mut Parts, state: &S) -> Result<Self> {
        let Path(params) =
            Path::from_request_parts(parts, state)
                .await
                .map_err(|error| match error {
                    PathRejection::FailedToDeserializePathParams(ref rejection)
                        if matches!(rejection.kind(), ErrorKind::InvalidUtf8InPathParam { .. }) =>
                    {
                        Problem::not_found()
                    }
                    _ => Problem::internal(error),
                })?;
        Ok(Self(params))
    }
}

pub fn router(app: App) -> Router {
    Router::new()
        .route("/healthz", get(|| async { Json(json!({"status": "ok"})) }))
        .route("/v1/runs", post(create_run))
        .route("/v1/runs/{run_id}", get(get_run))
        .route("/v1/runs/{run_id}/events", get(events))
        .route("/v1/runs/{run_id}/cancel", post(cancel))
        .route("/v1/runs/{run_id}/approvals/{call_id}", post(approve))
        .route("/v1/sessions/{session_id}/messages", get(messages))
        .route("/v1/notes", get(notes))
        .route("/v1/notes/{note_id}", get(note))
        .fallback(not_found)
        .method_not_allowed_fallback(not_found)
        .layer(middleware::from_fn_with_state(app.clone(), request_policy))
        .with_state(app)
}

async fn not_found() -> Problem {
    Problem::not_found()
}

// 一层处理中间件先处理预检，再鉴权，最后给所有响应（包括错误）加 CORS 头。
async fn request_policy(State(app): State<App>, mut req: Request, next: Next) -> Response {
    let preflight = req.method() == Method::OPTIONS;
    let origin = req
        .headers()
        .get(header::ORIGIN)
        .filter(|value| {
            value
                .to_str()
                .is_ok_and(|origin| app.config.cors_origins.contains(origin))
        })
        .cloned();

    let mut response = if preflight {
        StatusCode::NO_CONTENT.into_response()
    } else if req.uri().path().starts_with("/v1/") {
        match owner(req.headers(), &app) {
            Some(owner) => {
                req.extensions_mut().insert(owner);
                dispatch(req, next).await
            }
            None => Problem::new("unauthorized", "缺少或错误的 API Key").into_response(),
        }
    } else {
        dispatch(req, next).await
    };

    if let Some(origin) = origin {
        let headers = response.headers_mut();
        headers.insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, origin);
        headers.append(header::VARY, "Origin".parse().expect("合法响应头"));
        if preflight {
            headers.insert(
                header::ACCESS_CONTROL_ALLOW_METHODS,
                "GET, POST, OPTIONS".parse().expect("合法响应头"),
            );
            headers.insert(
                header::ACCESS_CONTROL_ALLOW_HEADERS,
                "Authorization, Content-Type, Idempotency-Key, Last-Event-ID"
                    .parse()
                    .expect("合法响应头"),
            );
        }
    }
    response
}

async fn dispatch(req: Request, next: Next) -> Response {
    // axum 的 get 路由也响应 HEAD，但规格把所有未列出的方法统一视为 404。
    if req.method() == Method::HEAD {
        return Problem::not_found().into_response();
    }
    next.run(req).await
}

fn owner(headers: &HeaderMap, app: &App) -> Option<Owner> {
    let raw = std::str::from_utf8(headers.get(header::AUTHORIZATION)?.as_bytes()).ok()?;
    let (scheme, key) = raw.split_once(' ')?;
    let key = key.trim_start_matches(' ');
    if !scheme.eq_ignore_ascii_case("Bearer")
        || key.is_empty()
        || key.chars().any(char::is_whitespace)
    {
        return None;
    }
    let hash = sha256(key);
    app.config
        .api_key_hashes
        .contains(&hash)
        .then_some(Owner(hash))
}

impl IntoResponse for Problem {
    fn into_response(self) -> Response {
        let status = match self.code.as_str() {
            "invalid_request" | "invalid_cursor" => StatusCode::BAD_REQUEST,
            "unauthorized" => StatusCode::UNAUTHORIZED,
            "not_found" => StatusCode::NOT_FOUND,
            "not_implemented" => StatusCode::NOT_IMPLEMENTED,
            "idempotency_conflict"
            | "session_busy"
            | "approval_conflict"
            | "run_not_waiting_approval" => StatusCode::CONFLICT,
            "invalid_tool_arguments" => StatusCode::UNPROCESSABLE_ENTITY,
            _ => StatusCode::INTERNAL_SERVER_ERROR,
        };
        let mut response = (status, Json(json!({"error": self}))).into_response();
        if status == StatusCode::UNAUTHORIZED {
            response.headers_mut().insert(
                header::WWW_AUTHENTICATE,
                "Bearer".parse().expect("合法响应头"),
            );
        }
        response
    }
}

fn invalid_request(fields: &[&str]) -> Problem {
    Problem::new("invalid_request", "请求参数不合法").with_details(json!({"fields": fields}))
}

async fn object_body(request: Request) -> Result<Map<String, Value>> {
    let mut stream = request.into_body().into_data_stream();
    let mut bytes = Vec::new();
    let mut size = 0;
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|_| invalid_request(&["body"]))?;
        size += chunk.len();
        if size <= BODY_LIMIT {
            bytes.extend_from_slice(&chunk);
        } else if size > BODY_LIMIT + DISCARD_LIMIT {
            break;
        }
    }
    if size > BODY_LIMIT {
        return Err(invalid_request(&["body"]));
    }
    match serde_json::from_slice(&bytes) {
        Ok(Value::Object(body)) => Ok(body),
        _ => Err(invalid_request(&["body"])),
    }
}

async fn create_run(
    State(app): State<App>,
    Extension(Owner(owner)): Extension<Owner>,
    request: Request,
) -> Result<impl IntoResponse> {
    let key = request
        .headers()
        .get("idempotency-key")
        .map(|value| String::from_utf8_lossy(value.as_bytes()).into_owned());
    let body = object_body(request).await?;
    let mut fields = Vec::new();
    let input = body
        .get("input")
        .and_then(Value::as_str)
        .filter(|text| (1..=8000).contains(&text.chars().count()));
    if input.is_none() {
        fields.push("input");
    }
    let session_id = match body.get("session_id") {
        None | Some(Value::Null) => None,
        Some(Value::String(value)) => Some(value.to_owned()),
        _ => {
            fields.push("session_id");
            None
        }
    };
    let key = match key {
        Some(value)
            if (1..=255).contains(&value.len())
                && value.bytes().all(|byte| byte.is_ascii_graphic()) =>
        {
            Some(value)
        }
        None => None,
        _ => {
            fields.push("Idempotency-Key");
            None
        }
    };
    if !fields.is_empty() {
        return Err(invalid_request(&fields));
    }

    let args = CreateRun {
        owner,
        input: input.unwrap_or_default().into(),
        session_id,
        key,
    };
    let (run, created) = app.create_run(args).await?;
    let status = if created {
        StatusCode::CREATED
    } else {
        StatusCode::OK
    };
    Ok((status, Json(json!({"run": run}))))
}

async fn get_run(
    State(app): State<App>,
    Extension(Owner(owner)): Extension<Owner>,
    IdPath(run_id): IdPath<String>,
) -> Result<Json<Value>> {
    let run = app
        .db
        .read(move |conn| db::owned_run(conn, &run_id, &owner))
        .await?;
    Ok(Json(json!({"run": run})))
}

async fn messages(
    State(app): State<App>,
    Extension(Owner(owner)): Extension<Owner>,
    IdPath(session_id): IdPath<String>,
) -> Result<Json<Value>> {
    let messages = app
        .db
        .read(move |conn| db::messages(conn, &session_id, &owner))
        .await?;
    Ok(Json(json!({"messages": messages})))
}

async fn note(
    State(app): State<App>,
    Extension(Owner(owner)): Extension<Owner>,
    IdPath(note_id): IdPath<String>,
) -> Result<Json<Value>> {
    let note = app
        .db
        .read(move |conn| db::note(conn, &note_id, &owner))
        .await?;
    Ok(Json(json!({"note": note})))
}

async fn notes(
    State(app): State<App>,
    Extension(Owner(owner)): Extension<Owner>,
    Query(query): Query<HashMap<String, String>>,
) -> Result<Json<Value>> {
    let limit = match query.get("limit") {
        None => 50,
        Some(raw) => parse_integer(raw)
            .filter(|limit| (1..=100).contains(limit))
            .ok_or_else(|| invalid_request(&["limit"]))? as usize,
    };
    let after = query.get("after").cloned();
    let (notes, more) = app
        .db
        .read(move |conn| {
            // 游标不存在时报错，不当成从头开始：否则客户端会把读过的笔记再读一遍，自己却不知道。
            if let Some(after) = &after
                && let Err(error) = db::note(conn, after, &owner)
            {
                return Err(match error.code.as_str() {
                    "not_found" => Problem::new("invalid_cursor", "after 指定的笔记不存在"),
                    _ => error,
                });
            }
            // 多取一条，用来判断后面还有没有。
            let mut notes = db::notes(conn, &owner, after.as_deref(), limit + 1)?;
            let more = notes.len() > limit;
            notes.truncate(limit);
            Ok((notes, more))
        })
        .await?;
    let next_after = notes.last().filter(|_| more).map(|note| note.id.clone());
    Ok(Json(json!({"notes": notes, "next_after": next_after})))
}

async fn cancel(
    State(app): State<App>,
    Extension(Owner(owner)): Extension<Owner>,
    IdPath(run_id): IdPath<String>,
) -> Result<Json<Value>> {
    let run = app.cancel(run_id, owner).await?;
    Ok(Json(json!({"run": run})))
}

async fn approve(
    State(app): State<App>,
    Extension(Owner(owner)): Extension<Owner>,
    IdPath((run_id, call_id)): IdPath<(String, String)>,
    request: Request,
) -> Result<Json<Value>> {
    app.require_call(run_id.clone(), call_id.clone(), owner.clone())
        .await?;
    let mut body = object_body(request).await?;
    let decision = body
        .remove("decision")
        .and_then(|value| value.as_str().map(str::to_owned));
    let arguments = body.remove("arguments");
    let mut fields = Vec::new();
    if !matches!(decision.as_deref(), Some("approve" | "reject")) {
        fields.push("decision");
    }
    if arguments
        .as_ref()
        .is_some_and(|value| !value.is_object() || decision.as_deref() == Some("reject"))
    {
        fields.push("arguments");
    }
    if !fields.is_empty() {
        return Err(invalid_request(&fields));
    }
    let run = app
        .decide(
            run_id,
            call_id,
            owner,
            decision.unwrap_or_default(),
            arguments,
        )
        .await?;
    Ok(Json(json!({"run": run})))
}

async fn events(
    State(app): State<App>,
    Extension(Owner(owner)): Extension<Owner>,
    IdPath(run_id): IdPath<String>,
    request: Request,
) -> Result<Response> {
    let query_id = run_id.clone();
    let run = app
        .db
        .read(move |conn| db::owned_run(conn, &query_id, &owner))
        .await?;
    let after = cursor(&request, run.last_seq)?;
    if run.status.is_terminal() && after == run.last_seq {
        return Ok(StatusCode::NO_CONTENT.into_response());
    }
    let stream = event_stream(app, run_id, after);
    Ok((
        [
            (header::CONTENT_TYPE, "text/event-stream"),
            (header::CACHE_CONTROL, "no-cache"),
        ],
        Body::from_stream(stream),
    )
        .into_response())
}

fn cursor(request: &Request, last: i64) -> Result<i64> {
    let invalid = || Problem::new("invalid_cursor", "游标不合法");
    let raw = if let Some(header) = request.headers().get("last-event-id") {
        header.to_str().map_err(|_| invalid())?.to_owned()
    } else {
        let query = request.uri().query().unwrap_or_default();
        serde_urlencoded::from_str::<Vec<(String, String)>>(query)
            .map_err(|_| invalid())?
            .into_iter()
            .find_map(|(name, value)| (name == "after").then_some(value))
            .unwrap_or_else(|| "0".into())
    };
    parse_cursor(&raw, last).ok_or_else(invalid)
}

fn parse_cursor(raw: &str, last: i64) -> Option<i64> {
    if raw.is_empty() || !raw.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    let significant = raw.trim_start_matches('0');
    let after = if significant.is_empty() {
        0
    } else {
        significant.parse().ok()?
    };
    (after <= last).then_some(after)
}

fn event_stream(
    app: App,
    run_id: String,
    mut after: i64,
) -> impl futures_util::Stream<Item = std::result::Result<String, Infallible>> {
    async_stream::stream! {
        // 先订阅提交信号。第一个查询之前已提交的事件由 SQLite 补发。
        let mut changes = app.db.subscribe();
        let heartbeat: Duration = app.config.heartbeat;
        let mut ping_at = Instant::now() + heartbeat;
        yield Ok("retry: 1000\n\n".into());

        loop {
            let id = run_id.clone();
            let batch = tokio::select! {
                biased;
                _ = app.shutdown.cancelled() => return,
                rows = app.db.read(move |conn| db::events_after(conn, &id, after)) => rows,
            };
            let Ok(batch) = batch else { return };
            if !batch.is_empty() {
                for event in batch {
                    if app.shutdown.is_cancelled() {
                        return;
                    }
                    after = event.seq;
                    let terminal = event.is_terminal();
                    let data = serde_json::to_string(&event).expect("事件可序列化");
                    yield Ok(format!("id: {}\nevent: {}\ndata: {}\n\n", event.seq, event.kind, data));
                    if terminal {
                        return;
                    }
                    ping_at = Instant::now() + heartbeat;
                }
                continue;
            }
            tokio::select! {
                biased;
                _ = app.shutdown.cancelled() => return,
                _ = sleep_until(ping_at) => {
                    yield Ok(": ping\n\n".into());
                    ping_at = Instant::now() + heartbeat;
                }
                signal = changes.changed() => {
                    if signal.is_err() {
                        return;
                    }
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::parse_cursor;

    #[test]
    fn cursor_uses_decimal_value_and_rejects_overflow() {
        assert_eq!(parse_cursor("00003", 4), Some(3));
        assert_eq!(parse_cursor(&"0".repeat(80), 4), Some(0));
        for raw in ["", "-0", "+1", " 1", "５", "5", "999999999999999999999"] {
            assert_eq!(parse_cursor(raw, 4), None);
        }
    }
}
