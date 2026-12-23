use axum::{Json, Router, extract::Path, routing::post};
use serde_json::Value;

async fn preview(Json(input): Json<Value>, Path(library): Path<String>) -> String {
    format!("{library} {input}")
}

fn main() {
    let _app: Router = Router::new().route("/libraries/{library}/preview", post(preview));
}
