use axum::{
    Router,
    extract::State,
    http::{HeaderMap, StatusCode, header},
    routing::{get, post},
};
use serde::Serialize;

#[derive(Clone)]
pub struct AppState {
    verifier: Verifier,
}

impl AppState {
    pub fn new() -> Self {
        Self {
            verifier: Verifier::demo(),
        }
    }
}

impl Default for AppState {
    fn default() -> Self {
        Self::new()
    }
}

#[derive(Clone)]
pub struct Verifier;

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct AuthContext {
    pub subject: String,
    pub tenant: String,
    pub scopes: Vec<String>,
}

impl Verifier {
    pub fn demo() -> Self {
        Self
    }

    // 固定身份资料由课程提供，模拟凭据验证成功后的资料。
    pub fn verify(&self, credential: &str) -> Option<AuthContext> {
        let (subject, tenant, scopes): (_, _, &[_]) = match credential {
            "demo-alice" => ("alice", "acme", &["runs:read"]),
            "demo-admin" => ("admin", "acme", &["runs:read", "runs:write"]),
            "demo-bob" => ("bob", "beta", &["runs:read", "runs:write:preview"]),
            _ => return None,
        };
        Some(AuthContext {
            subject: subject.into(),
            tenant: tenant.into(),
            scopes: scopes.iter().map(|scope| (*scope).into()).collect(),
        })
    }
}

pub fn authenticate(headers: &HeaderMap, verifier: &Verifier) -> Result<AuthContext, StatusCode> {
    let values = headers.get_all(header::AUTHORIZATION);
    let mut values = values.iter();
    let value = values.next().ok_or(StatusCode::UNAUTHORIZED)?;
    let raw = value.to_str().map_err(|_| StatusCode::UNAUTHORIZED)?;
    let (scheme, credential) = raw.split_once(' ').ok_or(StatusCode::UNAUTHORIZED)?;
    let credential = credential.trim_start_matches(' ');

    if values.next().is_some()
        || !scheme.eq_ignore_ascii_case("Bearer")
        || credential.is_empty()
        || credential.chars().any(char::is_whitespace)
    {
        return Err(StatusCode::UNAUTHORIZED);
    }

    verifier.verify(credential).ok_or(StatusCode::UNAUTHORIZED)
}

pub fn app(state: AppState) -> Router {
    Router::new()
        .route("/healthz", get(|| async { "ok" }))
        .route("/v1/me", get(me))
        .route("/v1/runs", post(start_run))
        .with_state(state)
}

async fn me(State(state): State<AppState>, headers: HeaderMap) -> Result<StatusCode, StatusCode> {
    authenticate(&headers, &state.verifier)?;
    Ok(StatusCode::NOT_IMPLEMENTED)
}

async fn start_run() -> StatusCode {
    StatusCode::NOT_IMPLEMENTED
}
