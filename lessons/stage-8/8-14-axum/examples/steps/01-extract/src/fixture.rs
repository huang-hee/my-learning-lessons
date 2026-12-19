use std::{sync::Arc, time::Duration};

use serde::Serialize;
use tokio::{sync::mpsc, time::sleep};

#[derive(Clone, Copy, Serialize)]
pub struct Policy {
    pub run_id: &'static str,
    pub library_id: &'static str,
    pub document_id: &'static str,
    pub version: &'static str,
    #[serde(skip)]
    passages: [&'static str; 2],
}

pub const POLICIES: [Policy; 3] = [
    Policy {
        run_id: "run_travel_v1",
        library_id: "travel",
        document_id: "expense-policy",
        version: "v1",
        passages: [
            "差旅住宿每晚上限 500 元。",
            "依据 travel/expense-policy v1。",
        ],
    },
    Policy {
        run_id: "run_travel_v2",
        library_id: "travel",
        document_id: "expense-policy",
        version: "v2",
        passages: [
            "差旅住宿每晚上限 650 元。",
            "依据 travel/expense-policy v2。",
        ],
    },
    Policy {
        run_id: "run_finance_v2",
        library_id: "finance",
        document_id: "expense-policy",
        version: "v2",
        passages: [
            "这份财务制度有独立口径。",
            "依据 finance/expense-policy v2。",
        ],
    },
];

#[derive(Clone)]
pub struct AppState {
    pub token: Arc<str>,
    pub source: Arc<dyn Fn(Policy) -> mpsc::Receiver<String> + Send + Sync>,
}

impl AppState {
    pub fn new(token: impl Into<Arc<str>>) -> Self {
        Self::with_source(token, fake_review)
    }

    pub fn with_source(
        token: impl Into<Arc<str>>,
        source: impl Fn(Policy) -> mpsc::Receiver<String> + Send + Sync + 'static,
    ) -> Self {
        Self {
            token: token.into(),
            source: Arc::new(source),
        }
    }
}

fn fake_review(policy: Policy) -> mpsc::Receiver<String> {
    let (sender, receiver) = mpsc::channel(1);
    tokio::spawn(async move {
        for passage in policy.passages {
            tokio::select! {
                _ = sender.closed() => return,
                _ = sleep(Duration::from_millis(450)) => {}
            }
            if sender.send(passage.to_owned()).await.is_err() {
                return;
            }
        }
    });
    receiver
}
