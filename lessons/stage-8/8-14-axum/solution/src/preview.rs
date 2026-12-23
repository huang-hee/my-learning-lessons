use axum::{
    Json,
    body::Bytes,
    extract::{FromRequest, Path, Request, rejection::PathRejection},
};
use serde_json::{Map, Value};

use crate::{
    error::ApiError,
    fixture::{POLICIES, Policy},
};

pub struct Preview {
    document_id: String,
    version: String,
}

impl<S: Send + Sync> FromRequest<S> for Preview {
    type Rejection = ApiError;

    async fn from_request(request: Request, state: &S) -> Result<Self, ApiError> {
        let unreadable = || ApiError::InvalidRequest(vec!["body"]);
        // 超过大小上限、读到一半断开，都在这里失败。
        let body = Bytes::from_request(request, state)
            .await
            .map_err(|_| unreadable())?;
        let fields: Map<String, Value> = serde_json::from_slice(&body).map_err(|_| unreadable())?;

        let text = |name| fields.get(name).and_then(Value::as_str).map(str::to_owned);
        match (text("document_id"), text("version")) {
            (Some(document_id), Some(version)) => Ok(Self {
                document_id,
                version,
            }),
            (document_id, version) => {
                // 一次说完所有出错的字段，不让调用方改一个试一次。
                let missing = [
                    ("document_id", document_id.is_none()),
                    ("version", version.is_none()),
                ];
                let wrong = missing.into_iter().filter(|(_, bad)| *bad);
                Err(ApiError::InvalidRequest(
                    wrong.map(|(name, _)| name).collect(),
                ))
            }
        }
    }
}

pub async fn preview(
    library_id: Result<Path<String>, PathRejection>,
    input: Preview,
) -> Result<Json<Policy>, ApiError> {
    let Path(library_id) = library_id?;
    POLICIES
        .into_iter()
        .find(|policy| {
            policy.library_id == library_id
                && policy.document_id == input.document_id
                && policy.version == input.version
        })
        .map(Json)
        .ok_or(ApiError::NotFound)
}
