use super::*;
use crate::policy::WebhookVerificationError;

pub(super) use crate::bff::ENTERPRISE_WEBHOOK_PATH as WEBHOOK_PATH;
pub(super) const MAX_REQUEST_BYTES: usize = 16 * 1024;

pub(super) fn has_internal_headers(headers: &HeaderMap) -> bool {
    headers.contains_key("x-edge-token") || headers.contains_key("x-enterprise-verified")
}

pub(super) async fn webhook(
    State(state): State<Arc<AppState>>,
    Extension(context): Extension<RequestContext>,
    request: Request,
) -> Response {
    let (parts, body) = request.into_parts();
    let request_id = &context.request_id;
    let mut content_types = parts.headers.get_all(header::CONTENT_TYPE).iter();
    let is_json = content_types
        .next()
        .is_some_and(|value| value.as_bytes().eq_ignore_ascii_case(b"application/json"))
        && content_types.next().is_none();
    if parts.uri.query().is_some()
        || !is_json
        || parts.headers.contains_key(header::CONTENT_ENCODING)
        || has_internal_headers(&parts.headers)
    {
        return bff_error_response(BffError::InvalidRequest, request_id);
    }
    let body = match read_request_body(body, MAX_REQUEST_BYTES, request_id).await {
        Ok(body) => body,
        Err(response) => return response,
    };
    if let Err(error) = state
        .policy
        .verify_webhook(request_id, &parts.headers, body.clone())
        .await
    {
        return match error {
            WebhookVerificationError::InvalidSignature => error_response(
                StatusCode::UNAUTHORIZED,
                "unauthorized",
                "Webhook 签名无效或已过期",
                request_id,
                false,
                None,
            ),
            WebhookVerificationError::Replay => error_response(
                StatusCode::CONFLICT,
                "invalid_request",
                "Webhook 签名已使用",
                request_id,
                false,
                None,
            ),
            WebhookVerificationError::BodyTooLarge => payload_too_large(request_id),
            WebhookVerificationError::Policy(error) => policy_error_response(error, request_id),
        };
    }

    let bff = state.bff.as_ref().expect("BFF 已配置时才注册 Webhook 路由");
    match bff.forward_enterprise_webhook(request_id, body).await {
        Ok(response) => response,
        Err(error) => bff_error_response(error, request_id),
    }
}

#[cfg(test)]
mod tests;
