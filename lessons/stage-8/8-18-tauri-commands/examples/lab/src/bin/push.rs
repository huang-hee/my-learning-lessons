use std::sync::mpsc;

use command_lab::{open_page, start};
use serde::Serialize;
use serde_json::json;
use tauri::ipc::Channel;
use tauri::test::{MockRuntime, mock_builder, mock_context, noop_assets};
use tauri::{Emitter, Event, Listener, WebviewWindow};

// region channel
#[derive(Clone, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
enum Progress {
    Started { total: usize },
    Read { name: &'static str },
    Finished,
}

#[tauri::command]
fn scan(on_event: Channel<Progress>) -> Result<usize, String> {
    let names = ["travel v1", "travel v2"];
    let send = |event| on_event.send(event).map_err(|error| error.to_string());
    send(Progress::Started { total: names.len() })?;
    for name in names {
        send(Progress::Read { name })?;
    }
    send(Progress::Finished)?;
    Ok(names.len())
}
// endregion channel

fn listen(page: &WebviewWindow<MockRuntime>, seen: &mpsc::Sender<String>) {
    let write = |how: &str| {
        let (who, seen) = (format!("{} 的{how}", page.label()), seen.clone());
        move |event: Event| {
            let _ = seen.send(format!("  {who} 收到 {}", event.payload()));
        }
    };
    // region listen
    // 页面写 listen('synced', …) 时，登记的目标是 Any，和这里一样
    page.listen_any("synced", write("默认监听"));
    // 页面写 getCurrentWebviewWindow().listen('synced', …) 时，目标是自己的窗口
    page.listen("synced", write("窗口监听"));
    // endregion listen
}

/// 事件送到几个监听者的先后不固定，排好序再打印。
fn print(received: &mpsc::Receiver<String>) {
    let mut lines: Vec<_> = received.try_iter().collect();
    lines.sort();
    println!("{}", lines.join("\n"));
}

fn main() {
    let app = mock_builder()
        .channel_interceptor(|_, channel, index, body| {
            println!("Channel {} 的第 {index} 条 {body:?}", channel.0);
            true
        })
        .invoke_handler(tauri::generate_handler![scan])
        .build(mock_context(noop_assets()))
        .expect("无法创建应用");
    let (main, history) = (open_page(&app, "main"), open_page(&app, "history"));

    println!("第一幕｜一次调用的进度走 Channel");
    let reply = start(&main, "scan", json!({ "onEvent": "__CHANNEL__:3" })).recv();
    println!("invoke 的结果 {:?}", reply.expect("命令没有返回"));

    println!("第二幕｜同一个事件，发给谁、谁收得到");
    let (seen, received) = mpsc::channel();
    listen(&main, &seen);
    listen(&history, &seen);
    println!("emit");
    // region emit
    app.emit("synced", json!({ "count": 2 })).expect("无法广播");
    // endregion emit
    print(&received);
    println!("emit_to history");
    // region emit-to
    app.emit_to("history", "synced", json!({ "count": 3 }))
        .expect("无法发送");
    // endregion emit-to
    print(&received);
}
