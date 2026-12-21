use axum::{extract::State, http::{HeaderMap, StatusCode}, response::IntoResponse, routing::get, Json, Router};
use serde::Serialize;
use std::sync::Arc;

#[derive(Clone)] pub struct AppState { verifier: Arc<Verifier> }
impl AppState { pub fn new() -> Self { Self { verifier: Arc::new(Verifier::demo()) } } }
#[derive(Clone)] pub struct Verifier { tokens: Vec<(String, Claims)> }
#[derive(Clone, Debug, PartialEq)] pub struct Claims { pub subject: String, pub tenant: String, pub scopes: Vec<String> }
impl Verifier { pub fn demo() -> Self { Self { tokens: vec![
    ("demo-alice".into(), Claims { subject:"alice".into(), tenant:"acme".into(), scopes:vec!["runs:read".into()] }),
    ("demo-admin".into(), Claims { subject:"admin".into(), tenant:"acme".into(), scopes:vec!["runs:read".into(),"runs:write".into()] }),
] } } }
#[derive(Serialize)] struct Identity { subject: String, tenant: String, scopes: Vec<String> }

pub fn authenticate(headers: &HeaderMap, verifier: &Verifier) -> Result<Claims, StatusCode> {
    let raw = headers.get("authorization").and_then(|v| v.to_str().ok()).ok_or(StatusCode::UNAUTHORIZED)?;
    let mut parts = raw.split_whitespace();
    let scheme = parts.next().ok_or(StatusCode::UNAUTHORIZED)?;
    if !scheme.eq_ignore_ascii_case("bearer") { return Err(StatusCode::UNAUTHORIZED); }
    let token = parts.next().ok_or(StatusCode::UNAUTHORIZED)?;
    if parts.next().is_some() { return Err(StatusCode::UNAUTHORIZED); }
    verifier.tokens.iter().find(|(candidate, _)| candidate == token).map(|(_, claims)| claims.clone()).ok_or(StatusCode::UNAUTHORIZED)
}
pub fn app(state: AppState) -> Router { Router::new().route("/healthz", get(|| async { "ok" })).route("/v1/me", get(me)).with_state(state) }
async fn me(State(state): State<AppState>, headers: HeaderMap) -> Result<impl IntoResponse, StatusCode> {
    let claims = authenticate(&headers, &state.verifier)?;
    Ok(Json(Identity { subject: claims.subject, tenant: claims.tenant, scopes: claims.scopes }))
}
