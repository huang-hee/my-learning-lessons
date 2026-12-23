use std::{
    sync::{Arc, Mutex},
    time::Duration,
};

use axum::extract::State;
use tokio::time::sleep;

type Recent = Arc<Mutex<Vec<String>>>;

async fn record(State(recent): State<Recent>) -> String {
    let mut recent = recent.lock().unwrap();
    sleep(Duration::from_millis(10)).await;
    recent.push("v2".to_owned());
    format!("{recent:?}")
}

/// 只用来排查：参数必须是 Send。
fn must_send<T: Send>(_: T) {}

fn main() {
    must_send(record(State(Recent::default())));
}
