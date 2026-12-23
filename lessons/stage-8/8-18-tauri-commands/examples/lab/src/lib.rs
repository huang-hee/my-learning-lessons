//! 示例共用的「页面」：从模拟窗口发起一次 invoke，等结果回来。

use std::sync::mpsc::{self, Receiver};

use serde_json::Value;
use tauri::ipc::{CallbackFn, InvokeBody, InvokeResponse};
use tauri::test::{INVOKE_KEY, MockRuntime};
use tauri::webview::InvokeRequest;
use tauri::{App, WebviewWindow, WebviewWindowBuilder};

pub fn open_page(app: &App<MockRuntime>, label: &str) -> WebviewWindow<MockRuntime> {
    WebviewWindowBuilder::new(app, label, Default::default())
        .build()
        .expect("无法创建模拟窗口")
}

/// 在当前线程发起调用，返回以后结果会送到接收端。
pub fn start(
    page: &WebviewWindow<MockRuntime>,
    command: &str,
    arguments: Value,
) -> Receiver<Result<Value, Value>> {
    let url = if cfg!(windows) {
        "http://tauri.localhost"
    } else {
        "tauri://localhost"
    };
    let request = InvokeRequest {
        cmd: command.into(),
        callback: CallbackFn(0),
        error: CallbackFn(1),
        url: url.parse().expect("固定地址"),
        body: InvokeBody::Json(arguments),
        headers: Default::default(),
        invoke_key: INVOKE_KEY.into(),
    };
    let (sender, receiver) = mpsc::channel();
    page.as_ref().clone().on_message(
        request,
        Box::new(move |_, _, response, _, _| {
            let _ = sender.send(match response {
                InvokeResponse::Ok(body) => Ok(body.deserialize().unwrap_or(Value::Null)),
                InvokeResponse::Err(error) => Err(error.0),
            });
        }),
    );
    receiver
}

/// 发起调用并打印结果：成功打印返回值，失败打印 Promise 拒绝时收到的值。
pub fn show(page: &WebviewWindow<MockRuntime>, command: &str, arguments: Value) {
    match start(page, command, arguments.clone()).recv() {
        Ok(Ok(value)) => println!("{command}({arguments})\n  成功 {value}"),
        Ok(Err(error)) => println!("{command}({arguments})\n  拒绝 {error}"),
        Err(_) => println!("{command}({arguments})\n  没有结果"),
    }
}
