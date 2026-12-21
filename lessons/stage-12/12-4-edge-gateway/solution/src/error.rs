use axum::{
    Json,
    http::StatusCode,
    response::{IntoResponse, Response},
};
use serde::Serialize;

use crate::RequestId;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ErrorBody {
    code: &'static str,
    message: &'static str,
    request_id: String,
}

#[derive(Serialize)]
struct ErrorResponse {
    error: ErrorBody,
}

pub(super) struct GatewayError {
    status: StatusCode,
    body: ErrorResponse,
}

impl GatewayError {
    pub(super) fn invalid_request(
        status: StatusCode,
        message: &'static str,
        request_id: RequestId,
    ) -> Self {
        Self {
            status,
            body: ErrorResponse {
                error: ErrorBody {
                    code: "invalid_request",
                    message,
                    request_id: request_id.0,
                },
            },
        }
    }
}

impl IntoResponse for GatewayError {
    fn into_response(self) -> Response {
        (self.status, Json(self.body)).into_response()
    }
}
