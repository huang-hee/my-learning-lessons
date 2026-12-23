use std::time::Instant;

use axum::{
    extract::{Request, State},
    http::{HeaderMap, HeaderName, HeaderValue},
    middleware::Next,
    response::Response,
};

use crate::fixture::{Access, AppState, ErrorDetail, new_request_id};

const REQUEST_ID: HeaderName = HeaderName::from_static("x-request-id");

pub async fn track(State(state): State<AppState>, request: Request, next: Next) -> Response {
    let started = Instant::now();
    let request_id = given_id(request.headers()).unwrap_or_else(new_request_id);
    let method = request.method().to_string();
    let path = request.uri().path().to_owned();

    let mut response = next.run(request).await;

    let value = HeaderValue::from_str(&request_id).expect("编号里只有可见的 ASCII 字符");
    response.headers_mut().insert(REQUEST_ID, value);
    let detail = response.extensions_mut().remove::<ErrorDetail>();
    (state.log)(Access {
        request_id,
        method,
        path,
        status: response.status().as_u16(),
        elapsed: started.elapsed(),
        detail: detail.map(|detail| detail.0),
    });
    response
}

/// 只有一个、长度 1～128、由字母数字和 . _ - 组成时才沿用客户端给的编号。
fn given_id(headers: &HeaderMap) -> Option<String> {
    let mut values = headers.get_all(REQUEST_ID).iter();
    let value = values.next()?.to_str().ok()?;
    let allowed = |byte: u8| byte.is_ascii_alphanumeric() || b"._-".contains(&byte);
    let valid =
        values.next().is_none() && (1..=128).contains(&value.len()) && value.bytes().all(allowed);
    valid.then(|| value.to_owned())
}
