use std::time::Duration;

use axum::{
    body::{Body, Bytes},
    extract::Request,
    http::{HeaderMap, HeaderName, HeaderValue, Method, StatusCode, Uri, Version, header},
    response::Response,
};
use base64::{Engine, engine::general_purpose};
use hyper_util::rt::TokioIo;
use reqwest::{Client, RequestBuilder, Url, redirect};

use crate::{
    config::BffConfig,
    policy::EdgeContext,
    serve::Stopping,
    upstream::{Call, Failure, FailureKind},
};

const TARGET: &str = "bff";
pub const MAX_REQUEST_BYTES: usize = 1024 * 1024;
pub const ENTERPRISE_WEBHOOK_PATH: &str = "/v1/webhooks/enterprise";
const MAX_RESPONSE_BYTES: usize = 8 * 1024 * 1024;
const IDEMPOTENCY_KEY: HeaderName = HeaderName::from_static("idempotency-key");
const MAX_IDEMPOTENCY_KEY_BYTES: usize = 255;
pub const REQUEST_BODY_TIMEOUT: Duration = Duration::from_secs(5);
const BFF_TIMEOUT: Duration = Duration::from_secs(15);
const RESPONSE_HEADERS: [HeaderName; 3] = [
    header::CACHE_CONTROL,
    header::CONTENT_TYPE,
    header::RETRY_AFTER,
];

pub struct BffClient {
    url: Url,
    token: HeaderValue,
    client: Client,
}

pub enum BffError {
    InvalidRequest,
    Timeout,
    Unavailable,
}

impl From<Failure> for BffError {
    fn from(failure: Failure) -> Self {
        match failure.kind {
            FailureKind::Timeout => Self::Timeout,
            _ => Self::Unavailable,
        }
    }
}

impl BffClient {
    pub fn new(config: BffConfig) -> Self {
        Self {
            url: config.url,
            token: config.token,
            client: Client::builder()
                .http1_only()
                .no_proxy()
                .redirect(redirect::Policy::none())
                .timeout(BFF_TIMEOUT)
                .build()
                .expect("固定的 BFF 客户端配置必须有效"),
        }
    }

    fn request(&self, method: Method, uri: &Uri, request_id: &str) -> RequestBuilder {
        let mut url = self.url.clone();
        url.set_path(uri.path());
        url.set_query(uri.query());
        self.client
            .request(method, url)
            .header("x-edge-token", self.token.clone())
            .header("x-request-id", request_id)
    }

    pub async fn forward(
        &self,
        method: Method,
        uri: &Uri,
        headers: &HeaderMap,
        context: &EdgeContext,
        body: Bytes,
    ) -> Result<Response, BffError> {
        let context_json = serde_json::to_vec(context).expect("Edge 上下文可序列化");
        let call = Call::start(TARGET, method.as_str(), uri.path())
            .for_request(&context.request_id, context.traceparent.as_deref());
        let mut request = self
            .request(method.clone(), uri, &context.request_id)
            .header(
                "x-edge-context",
                general_purpose::URL_SAFE_NO_PAD.encode(context_json),
            )
            .body(body);
        if let Some(key) = &context.idempotency_key {
            request = request.header(IDEMPOTENCY_KEY, key);
        }
        if let Some(traceparent) = &context.traceparent {
            request = request.header("traceparent", traceparent);
        }
        for name in [header::ORIGIN, header::CONTENT_TYPE] {
            if let Some(value) = single_header(headers, &name)? {
                request = request.header(name, value);
            }
        }
        exchange(request).await.map_err(|failure| {
            call.log(&failure);
            failure.into()
        })
    }

    pub async fn forward_enterprise_webhook(
        &self,
        request_id: &str,
        body: Bytes,
    ) -> Result<Response, BffError> {
        let uri = Uri::from_static(ENTERPRISE_WEBHOOK_PATH);
        let call = Call::start(TARGET, "POST", uri.path()).for_request(request_id, None);
        let request = self
            .request(Method::POST, &uri, request_id)
            .header(header::CONTENT_TYPE, "application/json")
            .header("x-enterprise-verified", "1")
            .body(body);
        exchange(request).await.map_err(|failure| {
            call.log(&failure);
            failure.into()
        })
    }

    pub async fn upgrade(
        &self,
        mut request: Request,
        request_id: &str,
    ) -> Result<Response, BffError> {
        let headers = request.headers();
        let key =
            single_header(headers, &header::SEC_WEBSOCKET_KEY)?.ok_or(BffError::InvalidRequest)?;
        let upgrade = single_header(headers, &header::UPGRADE)?;
        let version = single_header(headers, &header::SEC_WEBSOCKET_VERSION)?;
        if request.version() != Version::HTTP_11
            || !upgrade.is_some_and(|value| value.as_bytes().eq_ignore_ascii_case(b"websocket"))
            || version.is_none_or(|value| value != "13")
            || !has_upgrade_connection(headers)
            || !general_purpose::STANDARD
                .decode(key.as_bytes())
                .is_ok_and(|bytes| bytes.len() == 16)
            || single_header(headers, &header::CONTENT_LENGTH)?.is_some_and(|length| length != "0")
            || headers.contains_key(header::TRANSFER_ENCODING)
        {
            return Err(BffError::InvalidRequest);
        }

        let mut upstream = self
            .request(Method::GET, request.uri(), request_id)
            .header(header::UPGRADE, "websocket")
            .header(header::CONNECTION, "upgrade")
            .header(header::SEC_WEBSOCKET_VERSION, "13")
            .header(header::SEC_WEBSOCKET_KEY, key);
        if let Some(origin) = single_header(headers, &header::ORIGIN)? {
            upstream = upstream.header(header::ORIGIN, origin);
        }
        for name in [
            header::SEC_WEBSOCKET_PROTOCOL,
            header::SEC_WEBSOCKET_EXTENSIONS,
        ] {
            for value in headers.get_all(&name) {
                upstream = upstream.header(&name, value);
            }
        }

        let uri = request.uri().clone();
        let call = Call::start(TARGET, "GET", uri.path()).for_request(request_id, None);
        self.open_tunnel(upstream, &mut request)
            .await
            .map_err(|failure| {
                call.log(&failure);
                failure.into()
            })
    }

    async fn open_tunnel(
        &self,
        upstream: RequestBuilder,
        request: &mut Request,
    ) -> Result<Response, Failure> {
        let upstream = upstream.send().await?;
        if upstream.status() != StatusCode::SWITCHING_PROTOCOLS {
            return forward_response(upstream).await;
        }
        let mut response = Response::new(Body::empty());
        *response.status_mut() = StatusCode::SWITCHING_PROTOCOLS;
        copy_headers(
            upstream.headers(),
            response.headers_mut(),
            [
                header::UPGRADE,
                header::CONNECTION,
                header::SEC_WEBSOCKET_ACCEPT,
                header::SEC_WEBSOCKET_PROTOCOL,
                header::SEC_WEBSOCKET_EXTENSIONS,
            ],
        );
        let mut upstream = upstream.upgrade().await?;
        let stopping = request.extensions().get::<Stopping>().cloned();
        let downstream = hyper::upgrade::on(request);
        let relay = async move {
            if let Ok(downstream) = downstream.await {
                let _ = tokio::io::copy_bidirectional(&mut TokioIo::new(downstream), &mut upstream)
                    .await;
            }
        };
        tokio::spawn(async move {
            // 停机时直接断开两端。Edge 不解析消息，不知道字节流是否停在两帧之间，不能插入关闭帧
            match stopping {
                Some(stopping) => stopping.interrupt(relay).await,
                None => relay.await,
            }
        });
        Ok(response)
    }
}

pub fn idempotency_key(headers: &HeaderMap) -> Result<Option<&str>, BffError> {
    let Some(value) = single_header(headers, &IDEMPOTENCY_KEY)? else {
        return Ok(None);
    };
    let key = value.to_str().map_err(|_| BffError::InvalidRequest)?;
    if key.len() > MAX_IDEMPOTENCY_KEY_BYTES
        || key.trim().is_empty()
        || !key.bytes().all(|byte| (b' '..=b'~').contains(&byte))
    {
        return Err(BffError::InvalidRequest);
    }
    Ok(Some(key))
}

fn single_header<'a>(
    headers: &'a HeaderMap,
    name: &HeaderName,
) -> Result<Option<&'a HeaderValue>, BffError> {
    let all = headers.get_all(name);
    let mut values = all.iter();
    let value = values.next();
    if values.next().is_some() || value.is_some_and(|value| value.to_str().is_err()) {
        return Err(BffError::InvalidRequest);
    }
    Ok(value)
}

fn has_upgrade_connection(headers: &HeaderMap) -> bool {
    headers
        .get_all(header::CONNECTION)
        .iter()
        .filter_map(|value| value.to_str().ok())
        .flat_map(|value| value.split(','))
        .any(|token| token.trim().eq_ignore_ascii_case("upgrade"))
}

async fn exchange(request: RequestBuilder) -> Result<Response, Failure> {
    forward_response(request.send().await?).await
}

async fn forward_response(mut response: reqwest::Response) -> Result<Response, Failure> {
    let status = response.status();
    if status.is_informational() || status.is_redirection() {
        return Err(Failure::invalid(format!("状态码 {}", status.as_u16())));
    }
    let mut headers = HeaderMap::new();
    copy_headers(response.headers(), &mut headers, RESPONSE_HEADERS);
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await? {
        if body.len() + chunk.len() > MAX_RESPONSE_BYTES {
            return Err(Failure::invalid(format!(
                "响应超过 {MAX_RESPONSE_BYTES} 字节"
            )));
        }
        body.extend_from_slice(&chunk);
    }
    let mut response = Response::new(Body::from(body));
    *response.status_mut() = status;
    *response.headers_mut() = headers;
    Ok(response)
}

fn copy_headers(
    source: &HeaderMap,
    destination: &mut HeaderMap,
    allowed: impl IntoIterator<Item = HeaderName>,
) {
    for name in allowed {
        for value in source.get_all(&name) {
            destination.append(&name, value.clone());
        }
    }
}
