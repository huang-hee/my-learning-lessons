use axum::{
    Json, Router,
    body::Body,
    extract::rejection::JsonRejection,
    http::{Request, StatusCode},
    routing::post,
};
use serde::Deserialize;
use serde_json::{Value, json};

#[derive(Deserialize)]
struct Preview {
    version: String,
}

/// 提取失败时，函数根本不会运行。
async fn default_reply(Json(input): Json<Preview>) -> String {
    input.version
}

/// 参数写成 Result，失败交给函数自己处理。
async fn own_reply(
    input: Result<Json<Preview>, JsonRejection>,
) -> Result<String, (StatusCode, Json<Value>)> {
    let Json(input) = input.map_err(|rejection| {
        println!("    原因：{}", rejection.body_text());
        let error = json!({ "code": "invalid_request", "message": "请求内容不符合要求" });
        (StatusCode::BAD_REQUEST, Json(json!({ "error": error })))
    })?;
    Ok(input.version)
}

#[tokio::main]
async fn main() {
    let app = Router::new()
        .route("/default", post(default_reply))
        .route("/own", post(own_reply));
    for (what, media, body) in [
        ("没说是 JSON", "text/plain", r#"{"version":"v2"}"#),
        ("写了一半", "application/json", "{"),
        ("类型不对", "application/json", r#"{"version":2}"#),
    ] {
        println!("{what}");
        for path in ["/default", "/own"] {
            let request = Request::post(path).header("content-type", media);
            let request = request.body(Body::from(body)).unwrap();
            let (status, text) = axum_tour::send(&app, request).await;
            println!("  {path} {status} {text}");
        }
    }
}
