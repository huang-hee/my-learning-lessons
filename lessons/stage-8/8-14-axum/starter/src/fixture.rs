//! 已经写好，不用改：制度数据、模拟的文字来源、应用状态。
use std::{
    collections::hash_map::RandomState,
    hash::BuildHasher,
    sync::{
        Arc,
        atomic::{AtomicU64, Ordering},
    },
    time::Duration,
};

use serde::Serialize;
use sha2::{Digest, Sha256};
use tokio::{sync::mpsc, time::sleep};

#[derive(Clone, Copy, Serialize)]
pub struct Policy {
    pub run_id: &'static str,
    pub library_id: &'static str,
    pub document_id: &'static str,
    pub version: &'static str,
}

pub const POLICIES: [Policy; 3] = [
    Policy {
        run_id: "run_travel_v1",
        library_id: "travel",
        document_id: "expense-policy",
        version: "v1",
    },
    Policy {
        run_id: "run_travel_v2",
        library_id: "travel",
        document_id: "expense-policy",
        version: "v2",
    },
    Policy {
        run_id: "run_finance_v2",
        library_id: "finance",
        document_id: "expense-policy",
        version: "v2",
    },
];

/// 每次请求一条通道，文字一段一段地来。发送端释放，表示已经说完。
pub type Passages = mpsc::Receiver<String>;

/// 文字来源打不开。里面的原因只能给维护的人看。
#[derive(Debug)]
pub struct SourceError(pub String);

/// 内部错误的原因。放在响应的扩展里传给日志中间件，不会发给客户端。
#[derive(Clone)]
pub struct ErrorDetail(pub String);

/// 一次请求的日志。`detail` 只有内部错误才有。
#[derive(Clone, Debug)]
pub struct Access {
    pub request_id: String,
    pub method: String,
    pub path: String,
    pub status: u16,
    pub elapsed: Duration,
    pub detail: Option<String>,
}

#[derive(Clone)]
pub struct AppState {
    /// 只存凭据的 SHA-256 摘要，内存里没有明文。
    pub token_hash: [u8; 32],
    pub source: Arc<dyn Fn(Policy) -> Result<Passages, SourceError> + Send + Sync>,
    pub log: Arc<dyn Fn(Access) + Send + Sync>,
}

impl AppState {
    pub fn new(token: &str) -> Self {
        Self {
            token_hash: Sha256::digest(token).into(),
            source: Arc::new(fake_review),
            log: Arc::new(|_| {}),
        }
    }

    pub fn with_source(
        mut self,
        source: impl Fn(Policy) -> Result<Passages, SourceError> + Send + Sync + 'static,
    ) -> Self {
        self.source = Arc::new(source);
        self
    }

    pub fn with_log(mut self, log: impl Fn(Access) + Send + Sync + 'static) -> Self {
        self.log = Arc::new(log);
        self
    }
}

/// 生成一个新的请求编号。
pub fn new_request_id() -> String {
    static NEXT: AtomicU64 = AtomicU64::new(1);
    let order = NEXT.fetch_add(1, Ordering::Relaxed);
    format!("req-{order}-{:016x}", RandomState::new().hash_one(order))
}

fn fake_review(policy: Policy) -> Result<Passages, SourceError> {
    let passages = match policy.run_id {
        "run_travel_v2" => [
            "差旅住宿每晚上限 650 元。",
            "依据 travel/expense-policy v2。",
        ],
        "run_finance_v2" => [
            "这份财务制度有独立口径。",
            "依据 finance/expense-policy v2。",
        ],
        // 旧版只剩身份信息，原文已经归档。
        _ => return Err(SourceError("打不开 /srv/archive/travel-v1.md".to_owned())),
    };
    let (sender, receiver) = mpsc::channel(1);
    tokio::spawn(async move {
        for passage in passages {
            tokio::select! {
                _ = sender.closed() => return,
                _ = sleep(Duration::from_millis(450)) => {}
            }
            if sender.send(passage.to_owned()).await.is_err() {
                return;
            }
        }
    });
    Ok(receiver)
}
