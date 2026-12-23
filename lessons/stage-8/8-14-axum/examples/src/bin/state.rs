use std::{
    collections::HashMap,
    sync::{
        Arc, Mutex,
        atomic::{AtomicU64, Ordering},
    },
};

use axum::{
    Router,
    extract::{Path, State},
    routing::get,
};

#[derive(Clone)]
struct AppState {
    /// 启动后不再变，多个请求同时读，不用锁。
    limits: Arc<HashMap<&'static str, u32>>,
    /// 只是一个计数，用原子类型。
    served: Arc<AtomicU64>,
    /// 要边读边改的集合，才需要锁。
    recent: Arc<Mutex<Vec<String>>>,
}

async fn limit(State(state): State<AppState>, Path(version): Path<String>) -> String {
    state.served.fetch_add(1, Ordering::Relaxed);
    let limit = state.limits.get(version.as_str()).copied();
    // 这一句结束，锁就放开了，没有跨过 .await。
    state.recent.lock().unwrap().push(version);
    limit.map_or("没有这个版本".to_owned(), |limit| {
        format!("{limit} 元")
    })
}

#[tokio::main]
async fn main() {
    let state = AppState {
        limits: Arc::new(HashMap::from([("v1", 500), ("v2", 650)])),
        served: Arc::default(),
        recent: Arc::default(),
    };
    let app = Router::new()
        .route("/limits/{version}", get(limit))
        .with_state(state.clone());

    for version in ["v2", "v1", "v9"] {
        let (_, body) = axum_tour::get(&app, &format!("/limits/{version}")).await;
        println!("{version}：{body}");
    }
    println!("一共 {} 次", state.served.load(Ordering::Relaxed));
    println!("查过 {:?}", state.recent.lock().unwrap());
}
