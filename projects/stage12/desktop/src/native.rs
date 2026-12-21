use std::{
    fs,
    io::{Read, Write},
    net::IpAddr,
    path::{Path, PathBuf},
    sync::Mutex,
    time::Duration,
};

use reqwest::{
    StatusCode, Url,
    blocking::Client,
    header::{ACCEPT, AUTHORIZATION, HeaderValue},
    redirect::Policy,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use uuid::Uuid;

use crate::{
    Action, LocalExpectation, LocalState, Store,
    local::{valid_id, validate_text, validate_version},
};

const DENIED_ROUTE: &str = "桌面窗口无权调用此接口。";
const MAX_RESPONSE_BYTES: u64 = 4 * 1024 * 1024;
const DESKTOP_AUTH_ENV: &str = "STAGE12_DESKTOP_TOKEN";
const TENANT_HEADER: &str = "X-Stage12-Tenant";

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SaveRequest {
    workspace_id: String,
    event_id: String,
    device_id: String,
    base_version: u64,
    text: String,
}

impl SaveRequest {
    fn validate(&self) -> Result<(), &'static str> {
        if !valid_id(&self.workspace_id) || !valid_id(&self.event_id) || !valid_id(&self.device_id)
        {
            return Err("备注中的编号无效。");
        }
        validate_version(self.base_version)?;
        validate_text(&self.text)
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DesktopRequest {
    path: String,
    body: Option<SaveRequest>,
    key: Option<String>,
    tenant_id: Option<String>,
}

#[derive(Serialize)]
pub struct DesktopResponse {
    status: u16,
    body: Value,
}

fn query_is(query: &str, fields: &[&str]) -> bool {
    let mut values = query.split('&');
    fields.iter().all(|field| {
        values
            .next()
            .and_then(|pair| pair.split_once('='))
            .is_some_and(|(name, id)| name == *field && valid_id(id))
    }) && values.next().is_none()
}

fn validate_query(query: &str, fields: &[&str]) -> bool {
    match fields {
        [field] => query_is(query, &[*field]),
        [first, second] => {
            query_is(query, &[*first, *second]) || query_is(query, &[*second, *first])
        }
        _ => false,
    }
}

fn valid_tenant_selector(tenant: &str) -> bool {
    !tenant.is_empty()
        && tenant.len() <= 128
        && tenant
            .bytes()
            .all(|byte| byte.is_ascii_graphic() && byte != b',')
}

pub struct Edge {
    base: Url,
    authorization: HeaderValue,
    client: Client,
}

impl Edge {
    pub fn from_env() -> Result<Self, &'static str> {
        let url = std::env::var("STAGE12_EDGE_URL").map_err(|_| "缺少 STAGE12_EDGE_URL。")?;
        let token = std::env::var(DESKTOP_AUTH_ENV).map_err(|_| "缺少 STAGE12_DESKTOP_TOKEN。")?;
        Self::new(&url, &token)
    }

    fn new(url: &str, token: &str) -> Result<Self, &'static str> {
        let base = Url::parse(url).map_err(|_| "桌面网关地址无效。")?;
        let host = base.host_str().unwrap_or_default().trim_matches(['[', ']']);
        if base.scheme() != "http"
            || !host
                .parse::<IpAddr>()
                .is_ok_and(|address| address.is_loopback())
            || !base.username().is_empty()
            || base.password().is_some()
            || base.port() == Some(0)
            || base.path() != "/"
            || base.query().is_some()
            || base.fragment().is_some()
        {
            return Err("桌面网关必须是本机回环 HTTP 地址。");
        }
        let token = token.trim();
        if token.is_empty() || !token.bytes().all(|byte| byte.is_ascii_graphic()) {
            return Err("桌面网关凭据格式无效。");
        }
        let mut authorization = HeaderValue::from_str(&format!("Bearer {token}"))
            .map_err(|_| "桌面网关凭据格式无效。")?;
        authorization.set_sensitive(true);
        let client = Client::builder()
            .no_proxy()
            .redirect(Policy::none())
            .connect_timeout(Duration::from_secs(2))
            .timeout(Duration::from_secs(8))
            .build()
            .map_err(|_| "无法初始化桌面网关。")?;

        Ok(Self {
            base,
            authorization,
            client,
        })
    }

    fn request(&self, request: DesktopRequest) -> Result<DesktopResponse, &'static str> {
        let DesktopRequest {
            path,
            body,
            key,
            tenant_id,
        } = request;
        if tenant_id
            .as_deref()
            .is_some_and(|tenant| !valid_tenant_selector(tenant))
        {
            return Err("租户编号无效。");
        }
        let mut url = self.base.clone();
        let builder = match (body, key) {
            (None, None) => {
                let (route, query) = path.split_once('?').unwrap_or((&path, ""));
                let allowed = match route {
                    "/v1/workspaces" | "/v1/tenants" => path == route,
                    "/v1/enterprise" => validate_query(query, &["workspaceId"]),
                    "/v1/desktop/notes" => validate_query(query, &["workspaceId", "eventId"]),
                    _ => false,
                };
                if !allowed {
                    return Err(DENIED_ROUTE);
                }
                url.set_path(route);
                url.set_query((!query.is_empty()).then_some(query));
                self.client.get(url)
            }
            (Some(body), Some(key)) if path == "/v1/desktop/notes" => {
                body.validate()?;
                if !valid_id(&key) {
                    return Err("备注幂等键无效。");
                }
                url.set_path(&path);
                self.client
                    .post(url)
                    .header("Idempotency-Key", key)
                    .json(&body)
            }
            _ => return Err(DENIED_ROUTE),
        };
        let builder = if let Some(tenant) = tenant_id {
            builder.header(TENANT_HEADER, tenant)
        } else {
            builder
        };
        let response = builder
            .header(ACCEPT, "application/json")
            .header(AUTHORIZATION, self.authorization.clone())
            .send()
            .map_err(|_| "无法连接工作台，草稿仍保存在本机。")?;
        let status = response.status();
        if status.is_redirection() {
            return Err("桌面网关返回了重定向。");
        }
        read_response(status, response)
    }
}

fn read_response(status: StatusCode, response: impl Read) -> Result<DesktopResponse, &'static str> {
    let mut bytes = Vec::new();
    response
        .take(MAX_RESPONSE_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "无法读取工作台响应。")?;
    if bytes.len() as u64 > MAX_RESPONSE_BYTES {
        return Err("工作台响应过大。");
    }
    let body = serde_json::from_slice(&bytes).map_err(|_| "工作台未返回有效 JSON。")?;
    Ok(DesktopResponse {
        status: status.as_u16(),
        body,
    })
}

pub struct Desktop {
    store: Mutex<Store>,
    exports: PathBuf,
    edge: Edge,
}

impl Desktop {
    pub fn open(root: &Path, edge: Edge) -> Result<Self, &'static str> {
        fs::create_dir_all(root).map_err(|_| "无法创建工作台的数据目录。")?;
        let store = Store::open(&root.join("desktop.sqlite3"))?;
        Ok(Self {
            store: Mutex::new(store),
            exports: root.join("exports"),
            edge,
        })
    }

    pub fn local(
        &self,
        action: Action,
        expected: Option<LocalExpectation>,
    ) -> Result<LocalState, &'static str> {
        let mut store = self.store.lock().map_err(|_| "无法访问桌面核对状态。")?;
        let Action::Export {
            workspace_id,
            event_id,
        } = action
        else {
            return store.apply_guarded(action, expected);
        };
        let state = store.apply(Action::Read {
            workspace_id,
            event_id,
        })?;
        drop(store);
        export(&self.exports, &state)?;
        Ok(state)
    }

    pub fn request(&self, request: DesktopRequest) -> Result<DesktopResponse, &'static str> {
        self.edge.request(request)
    }
}

fn export(directory: &Path, state: &LocalState) -> Result<(), &'static str> {
    const FAILED: &str = "无法导出核对记录。";
    fs::create_dir_all(directory).map_err(|_| FAILED)?;
    if !fs::symlink_metadata(directory)
        .map_err(|_| FAILED)?
        .is_dir()
    {
        return Err(FAILED);
    }
    let output = json!({
        "workspaceId": state.workspace_id,
        "eventId": state.event_id,
        "deviceId": state.device_id,
        "version": state.version,
        "text": state.text,
        "pending": state.pending.as_ref().map(|pending| json!({
            "baseVersion": pending.base_version,
            "text": pending.text,
        })),
        "conflict": state.conflict,
    });
    let path = directory.join(format!("review-{}.json", Uuid::new_v4()));
    let mut temp = tempfile::NamedTempFile::new_in(directory).map_err(|_| FAILED)?;
    serde_json::to_writer_pretty(&mut temp, &output).map_err(|_| FAILED)?;
    temp.write_all(b"\n").map_err(|_| FAILED)?;
    temp.as_file().sync_all().map_err(|_| FAILED)?;
    temp.persist_noclobber(path).map_err(|_| FAILED)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::{
        io::{BufRead, BufReader},
        net::TcpListener,
        thread,
    };

    use super::*;

    fn request(json: Value) -> DesktopRequest {
        serde_json::from_value(json).unwrap()
    }

    fn serve_once(
        status: &str,
        body: &str,
        extra_headers: &str,
    ) -> (String, thread::JoinHandle<String>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let reply = format!(
            "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n{extra_headers}\r\n{body}",
            body.len(),
        );
        let handle = thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            socket
                .set_read_timeout(Some(Duration::from_secs(3)))
                .unwrap();
            socket
                .set_write_timeout(Some(Duration::from_secs(3)))
                .unwrap();
            let mut reader = BufReader::new(&mut socket);
            let mut headers = String::new();
            let mut body_length = 0;
            loop {
                let mut line = String::new();
                assert!(reader.read_line(&mut line).unwrap() > 0);
                if line == "\r\n" {
                    break;
                }
                if let Some(value) = line.to_ascii_lowercase().strip_prefix("content-length:") {
                    body_length = value.trim().parse().unwrap();
                }
                headers.push_str(&line);
            }
            let mut payload = vec![0; body_length];
            reader.read_exact(&mut payload).unwrap();
            socket.write_all(reply.as_bytes()).unwrap();
            headers.push_str("\r\n");
            headers.push_str(&String::from_utf8(payload).unwrap());
            headers
        });
        (url, handle)
    }

    #[test]
    fn desktop_request_forwards_exact_methods_credentials_and_json() {
        for (path, tenant) in [
            ("/v1/tenants", None),
            ("/v1/workspaces", Some("g7-demo")),
            ("/v1/enterprise?workspaceId=ws-1", Some("g7-demo")),
            (
                "/v1/desktop/notes?eventId=evt_1&workspaceId=ws-1",
                Some("g7-demo"),
            ),
        ] {
            let (url, server) = serve_once("200 OK", r#"{"items":[]}"#, "");
            let edge = Edge::new(&url, "test-demo-token").unwrap();
            let response = edge
                .request(request(json!({"path": path, "tenantId": tenant})))
                .unwrap();
            let received = server.join().unwrap();
            assert!(received.starts_with(&format!("GET {path} HTTP/1.1\r\n")));
            let headers = received.to_ascii_lowercase();
            assert!(headers.contains("\r\nauthorization: bearer test-demo-token\r\n"));
            assert!(headers.contains("\r\nx-stage12-tenant: g7-demo\r\n") == tenant.is_some());
            assert_eq!(
                json!({"status": 200, "body": {"items": []}}),
                serde_json::to_value(response).unwrap()
            );
        }

        let (url, server) = serve_once(
            "409 Conflict",
            r#"{"error":{"code":"invalid_request"}}"#,
            "",
        );
        let edge = Edge::new(&url, "test-demo-token").unwrap();
        let body = json!({
            "workspaceId": "ws", "eventId": "evt", "deviceId": "dev",
            "baseVersion": 1, "text": "备注📝",
        });
        let response = edge
            .request(request(json!({
                "path": "/v1/desktop/notes", "body": body, "key": "original-key", "tenantId": "g7-demo",
            })))
            .unwrap();
        let received = server.join().unwrap();
        assert!(received.starts_with("POST /v1/desktop/notes HTTP/1.1\r\n"));
        let headers = received.to_ascii_lowercase();
        assert!(headers.contains("\r\nidempotency-key: original-key\r\n"));
        assert!(headers.contains("\r\nx-stage12-tenant: g7-demo\r\n"));
        let (_, payload) = received.split_once("\r\n\r\n").unwrap();
        assert_eq!(serde_json::from_str::<Value>(payload).unwrap(), body);
        assert_eq!(response.status, 409);
        assert_eq!(response.body, json!({"error": {"code": "invalid_request"}}));
    }

    #[test]
    fn desktop_request_denies_other_origins_paths_and_redirects() {
        for url in [
            "http://localhost:4070",
            "http://example.org:4070",
            "https://127.0.0.1:4070",
            "http://127.0.0.1:4070/base",
            "http://user:pass@127.0.0.1:4070/",
        ] {
            assert!(Edge::new(url, "test-token").is_err());
        }
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        let edge = Edge::new(
            &format!("http://{}", listener.local_addr().unwrap()),
            "test-token",
        )
        .unwrap();
        for path in [
            "//127.0.0.1/v1/workspaces",
            "http://127.0.0.1/v1/workspaces",
            "/v1/workspaces?",
            "/v1/tenants?",
            "/v1/tenants?tenantId=g7-demo",
            "/v1/enterprise?workspaceId=ws&workspaceId=other",
            "/v1/desktop/notes?eventId=evt%2F1&workspaceId=ws",
            "/v1/desktop/notes?eventId=evt&workspaceId=ws&admin=1",
            "/v1/desktop/notes/../workspaces",
            "/v1/runs",
            "/internal/desktop/notes",
        ] {
            assert_eq!(
                edge.request(request(json!({"path": path}))).err(),
                Some(DENIED_ROUTE)
            );
        }
        for field in ["headers", "authorization", "method"] {
            let mut payload = json!({"path": "/v1/tenants"});
            payload[field] = json!("unexpected");
            assert!(serde_json::from_value::<DesktopRequest>(payload).is_err());
        }
        for tenant in ["", "g2-demo,g7-demo", "g7 demo", &"x".repeat(129)] {
            assert_eq!(
                edge.request(request(
                    json!({"path": "/v1/workspaces", "tenantId": tenant})
                ))
                .err(),
                Some("租户编号无效。")
            );
        }
        assert_eq!(
            listener.accept().err().unwrap().kind(),
            std::io::ErrorKind::WouldBlock
        );

        let location = format!(
            "Location: http://{}/v1/workspaces\r\n",
            listener.local_addr().unwrap()
        );
        let (url, server) = serve_once("302 Found", "{}", &location);
        let edge = Edge::new(&url, "test-token").unwrap();
        assert_eq!(
            edge.request(request(json!({"path": "/v1/workspaces"})))
                .err(),
            Some("桌面网关返回了重定向。"),
        );
        server.join().unwrap();
        assert_eq!(
            listener.accept().err().unwrap().kind(),
            std::io::ErrorKind::WouldBlock
        );
    }

    #[test]
    fn native_exports_stay_in_app_data_and_keep_existing_records() {
        let root = tempfile::tempdir().unwrap();
        let desktop = Desktop::open(
            root.path(),
            Edge::new("http://127.0.0.1:4070", "demo-bearer").unwrap(),
        )
        .unwrap();
        let current = desktop
            .local(
                Action::Read {
                    workspace_id: "ws".into(),
                    event_id: "event-1".into(),
                },
                None,
            )
            .unwrap();
        let state = desktop
            .local(
                Action::Save {
                    workspace_id: "ws".into(),
                    event_id: "event-1".into(),
                    text: "备注原文".into(),
                },
                Some(LocalExpectation::from(&current)),
            )
            .unwrap();
        let pending_key = state.pending.unwrap().key;
        for _ in 0..2 {
            desktop
                .local(
                    Action::Export {
                        workspace_id: "ws".into(),
                        event_id: "event-1".into(),
                    },
                    None,
                )
                .unwrap();
        }
        let exports: Vec<_> = fs::read_dir(root.path().join("exports")).unwrap().collect();
        assert_eq!(exports.len(), 2);
        for entry in exports {
            let entry = entry.unwrap();
            assert!(entry.file_name().to_string_lossy().starts_with("review-"));
            let data = fs::read_to_string(entry.path()).unwrap();
            assert!(!data.contains(&pending_key));
            assert!(!data.contains("demo-bearer"));
            let data: Value = serde_json::from_str(&data).unwrap();
            assert_eq!(data["pending"]["text"], "备注原文");
        }
    }

    #[test]
    #[ignore = "需要本地工作台测试栈、授权凭据和一条已同步回执"]
    fn desktop_request_against_live_stack() {
        let workspace_id =
            std::env::var("STAGE12_DESKTOP_SMOKE_WORKSPACE_ID").expect("需要测试工作区编号");
        let event_id = std::env::var("STAGE12_DESKTOP_SMOKE_EVENT_ID").expect("需要测试回执编号");
        assert!(valid_id(&workspace_id) && valid_id(&event_id));
        let directory = tempfile::tempdir().unwrap();
        let desktop = Desktop::open(directory.path(), Edge::from_env().unwrap()).unwrap();

        let workspaces = desktop
            .request(request(json!({"path": "/v1/workspaces"})))
            .unwrap();
        assert_eq!(workspaces.status, 200);
        let entries = workspaces.body["workspaces"].as_array().unwrap();
        assert!(entries.iter().any(|entry| entry["id"] == workspace_id));

        let overview = desktop
            .request(request(json!({
                "path": format!("/v1/enterprise?workspaceId={workspace_id}"),
            })))
            .unwrap();
        assert_eq!(overview.status, 200);
        let receipts = overview.body["receipts"].as_array().unwrap();
        assert!(receipts.iter().any(|receipt| {
            receipt["eventId"] == event_id
                && matches!(
                    receipt["localStatus"].as_str(),
                    Some("approved" | "rejected")
                )
        }));

        let note_path = format!("/v1/desktop/notes?workspaceId={workspace_id}&eventId={event_id}");
        let note = desktop
            .request(request(json!({"path": note_path})))
            .unwrap();
        assert_eq!(note.status, 200);
        assert_eq!(note.body["workspaceId"], workspace_id);
        assert_eq!(note.body["eventId"], event_id);
        assert_eq!(note.body["canWrite"], true);
        let current = desktop
            .local(
                Action::Refresh {
                    workspace_id: workspace_id.clone(),
                    event_id: event_id.clone(),
                    version: note.body["version"].as_u64().unwrap(),
                    text: note.body["text"].as_str().unwrap().into(),
                },
                None,
            )
            .unwrap();
        let queued = desktop
            .local(
                Action::Save {
                    workspace_id: workspace_id.clone(),
                    event_id: event_id.clone(),
                    text: format!("桌面真实链路核对 {}", Uuid::new_v4()),
                },
                Some(LocalExpectation::from(&current)),
            )
            .unwrap();
        let pending = queued.pending.unwrap();
        let submission = json!({
            "path": "/v1/desktop/notes",
            "body": {
                "workspaceId": workspace_id,
                "eventId": event_id,
                "deviceId": queued.device_id,
                "baseVersion": pending.base_version,
                "text": pending.text,
            },
            "key": pending.key,
        });
        let saved = desktop.request(request(submission.clone())).unwrap();
        assert_eq!(saved.status, 200);
        let version = saved.body["version"].as_u64().unwrap();
        assert_eq!(version, pending.base_version + 1);
        assert_eq!(saved.body["text"], pending.text);
        let retry = desktop.request(request(submission)).unwrap();
        assert_eq!(retry.status, 200);
        assert!(retry.body == saved.body, "补发结果必须与原写入一致");

        let ready = desktop
            .local(
                Action::Ack {
                    workspace_id,
                    event_id,
                    key: pending.key,
                    version,
                    text: pending.text,
                },
                None,
            )
            .unwrap();
        assert!(ready.pending.is_none());
        let note = desktop
            .request(request(json!({"path": note_path})))
            .unwrap();
        assert_eq!(note.status, 200);
        assert_eq!(note.body["version"], ready.version);
        assert_eq!(note.body["text"], ready.text);
        let audit = note.body["audit"].as_array().unwrap().last().unwrap();
        assert_eq!(audit["deviceId"], ready.device_id);
        assert_eq!(audit["version"], ready.version);
    }
}
