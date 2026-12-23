use axum::response::IntoResponse;

struct Policy;

async fn preview() -> Policy {
    Policy
}

/// 只用来排查：函数的返回值能不能变成响应。
fn must_respond<T: IntoResponse>(_: impl Future<Output = T>) {}

fn main() {
    must_respond(preview());
}
