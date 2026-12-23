use std::task::{Context, Poll};

use axum::{Router, extract::Request, routing::get};
use tower::{Layer, Service};

/// 拿到里面的服务，交回一个包了一层的服务。
#[derive(Clone)]
struct CountLayer(&'static str);

impl<S> Layer<S> for CountLayer {
    type Service = Count<S>;

    fn layer(&self, inner: S) -> Count<S> {
        Count {
            name: self.0,
            inner,
        }
    }
}

#[derive(Clone)]
struct Count<S> {
    name: &'static str,
    inner: S,
}

impl<S: Service<Request>> Service<Request> for Count<S> {
    type Response = S::Response;
    type Error = S::Error;
    type Future = S::Future;

    /// 里面的服务能不能再接一个请求。限流类的层在这里排队。
    fn poll_ready(&mut self, context: &mut Context<'_>) -> Poll<Result<(), S::Error>> {
        self.inner.poll_ready(context)
    }

    fn call(&mut self, request: Request) -> S::Future {
        println!("{} 收到 {}", self.name, request.uri());
        self.inner.call(request)
    }
}

#[tokio::main]
async fn main() {
    let app = Router::new()
        .route("/v1", get(|| async { "500 元" }))
        .route("/v2", get(|| async { "650 元" }))
        .layer(CountLayer("计数层"));
    println!("{:?}", axum_tour::get(&app, "/v2").await);
}
