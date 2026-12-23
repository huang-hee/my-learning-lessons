use axum::{Json, extract::FromRequestParts};
use serde_json::Value;

/// 只用来排查：T 能不能放在最后一个参数之前。() 是状态的类型。
fn can_go_first<T: FromRequestParts<()>>() {}

fn main() {
    can_go_first::<Json<Value>>();
}
