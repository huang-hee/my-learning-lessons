use axum::{
    Router,
    extract::State,
    http::{HeaderMap, StatusCode},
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

pub fn authenticate(_headers: &HeaderMap, _verifier: &Verifier) -> Result<AuthContext, StatusCode> {
    // TODO：提取 Bearer 凭据，向 Verifier 查询身份。
    Err(StatusCode::UNAUTHORIZED)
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
