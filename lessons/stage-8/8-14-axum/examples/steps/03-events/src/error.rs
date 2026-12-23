use axum::{
    Json,
    extract::rejection::PathRejection,
    http::{HeaderValue, StatusCode, header::WWW_AUTHENTICATE},
    response::{IntoResponse, Response},
};
use serde_json::json;

use crate::fixture::{ErrorDetail, SourceError};

#[derive(Debug)]
pub enum ApiError {
    /// 请求内容不对，列出出错的字段。
    InvalidRequest(Vec<&'static str>),
    Unauthorized,
    NotFound,
    /// 服务自己的问题。原因只进日志。
    Internal(String),
}

impl From<SourceError> for ApiError {
    fn from(error: SourceError) -> Self {
        Self::Internal(error.0)
    }
}

impl From<PathRejection> for ApiError {
    fn from(rejection: PathRejection) -> Self {
        if rejection.status().is_client_error() {
            // 地址里的编码解不开，当成没有这个资源。
            Self::NotFound
        } else {
            // 路由里没有这个参数，是我们自己写错了。
            Self::Internal(rejection.body_text())
        }
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let (status, code, message) = match &self {
            Self::InvalidRequest(_) => (
                StatusCode::BAD_REQUEST,
                "invalid_request",
                "请求内容不符合要求",
            ),
            Self::Unauthorized => (
                StatusCode::UNAUTHORIZED,
                "unauthorized",
                "缺少凭据，或凭据不正确",
            ),
            Self::NotFound => (StatusCode::NOT_FOUND, "not_found", "没有找到"),
            Self::Internal(_) => (
                StatusCode::INTERNAL_SERVER_ERROR,
                "internal_error",
                "服务内部出错了",
            ),
        };
        let mut error = json!({ "code": code, "message": message });
        if let Self::InvalidRequest(fields) = &self {
            error["details"] = json!({ "fields": fields });
        }
        let mut response = (status, Json(json!({ "error": error }))).into_response();
        match self {
            Self::Unauthorized => {
                let scheme = HeaderValue::from_static("Bearer");
                response.headers_mut().insert(WWW_AUTHENTICATE, scheme);
            }
            Self::Internal(detail) => {
                response.extensions_mut().insert(ErrorDetail(detail));
            }
            _ => {}
        }
        response
    }
}
