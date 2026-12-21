use axum::{
    Extension, Json, Router,
    extract::{Request, State},
    http::{HeaderMap, StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use serde::Serialize;
use serde_json::json;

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
    let protected = Router::new()
        .route("/v1/me", get(me))
        .route("/v1/runs", post(start_run))
        .route_layer(middleware::from_fn_with_state(state, require_identity));

    Router::new()
        .route("/healthz", get(|| async { "ok" }))
        .merge(protected)
}

async fn require_identity(
    State(state): State<AppState>,
    mut request: Request,
    next: Next,
) -> Response {
    match authenticate(request.headers(), &state.verifier) {
        Ok(context) => {
            request.extensions_mut().insert(context);
            next.run(request).await
        }
        Err(status) => (
            status,
            [(header::WWW_AUTHENTICATE, "Bearer")],
            Json(json!({"error": {"code": "unauthorized", "message": "缺少或错误的 Bearer 凭据"}})),
        )
            .into_response(),
    }
}

async fn me(Extension(context): Extension<AuthContext>) -> Json<AuthContext> {
    Json(context)
}

async fn start_run(Extension(context): Extension<AuthContext>) -> StatusCode {
    if context.scopes.iter().any(|scope| scope == "runs:write") {
        StatusCode::NO_CONTENT
    } else {
        StatusCode::FORBIDDEN
    }
}
