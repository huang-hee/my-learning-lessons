use std::{convert::Infallible, time::Duration};

use async_stream::stream;
use axum::{
    Router,
    http::StatusCode,
    response::sse::{Event, KeepAlive, Sse},
    routing::get,
};
use tokio::time::sleep;
use tower_http::timeout::TimeoutLayer;

#[tokio::main]
async fn main() {
    let events = || async {
        let stream = stream! {
            yield Ok::<_, Infallible>(Event::default().data("第一段"));
            sleep(Duration::from_millis(500)).await;
            yield Ok(Event::default().data("第二段"));
        };
        // 200 毫秒没有事件，就发一行注释。
        Sse::new(stream).keep_alive(KeepAlive::new().interval(Duration::from_millis(200)))
    };
    let limit = Duration::from_millis(100);
    let app = Router::new()
        .route("/events", get(events))
        .layer(TimeoutLayer::with_status_code(
            StatusCode::GATEWAY_TIMEOUT,
            limit,
        ));

    let (status, body) = axum_tour::get(&app, "/events").await;
    println!("{status}\n{body}");
}
