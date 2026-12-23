use std::{
    sync::{Arc, Mutex},
    time::Duration,
};

use axum::{Router, extract::State, routing::get};
use tokio::time::sleep;

type Recent = Arc<Mutex<Vec<String>>>;

async fn record(State(recent): State<Recent>) -> String {
    let mut recent = recent.lock().unwrap();
    sleep(Duration::from_millis(10)).await;
    recent.push("v2".to_owned());
    format!("{recent:?}")
}

fn main() {
    let _app = Router::new()
        .route("/recent", get(record))
        .with_state(Recent::default());
}
