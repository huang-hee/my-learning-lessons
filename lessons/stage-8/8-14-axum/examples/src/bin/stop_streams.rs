use std::{convert::Infallible, time::Duration};

use async_stream::stream;
use axum::{
    Router,
    response::sse::{Event, Sse},
    routing::get,
};
use tokio::{sync::watch, time::sleep};

#[tokio::main]
async fn main() {
    let (stop, stopping) = watch::channel(false);
    let events = move || {
        let mut stopping = stopping.clone();
        async move {
            Sse::new(stream! {
                for number in 1.. {
                    yield Ok::<_, Infallible>(Event::default().data(format!("第 {number} 段")));
                    tokio::select! {
                        _ = stopping.wait_for(|stop| *stop) => break,
                        _ = sleep(Duration::from_millis(200)) => {}
                    }
                }
                yield Ok(Event::default().event("closing").data("服务要停了"));
            })
        }
    };
    let app = Router::new().route("/events", get(events));

    let shutdown = async {
        sleep(Duration::from_millis(300)).await;
        stop.send(true).expect("还有流在听");
    };
    let ((_, body), ()) = tokio::join!(axum_tour::get(&app, "/events"), shutdown);
    println!("{body}");
}
