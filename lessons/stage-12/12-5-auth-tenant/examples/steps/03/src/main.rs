use lesson_12_5_auth_tenant::{app, AppState};
fn main() { let _router = app(AppState::new()); println!("Auth Edge 已启动"); }
