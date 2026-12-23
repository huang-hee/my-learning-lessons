mod harness;

use std::sync::Arc;
use std::sync::mpsc;
use std::thread;

use harness::*;
use serde_json::{Value, json};

#[test]
fn page_reads_policy() {
    let desk = desktop();
    let main = desk.window("main");
    for (version, text) in [(1, "第一版：每晚 500 元"), (2, "第二版：每晚 650 元")] {
        let reply = invoke(&main, "read_policy", policy(version)).wait("read_policy ");
        same(
            &succeeded(reply, "主窗口读取登记过的制度"),
            &json!({ "library": "travel", "document": "expense-policy", "version": version, "text": text }),
            "页面拿到的制度不对",
        );
    }
    desk.texts.lock().unwrap()[1] = "第二版刚改过".to_owned();
    let reply = invoke(&main, "read_policy", policy(2)).wait("read_policy ");
    same(
        &succeeded(reply, "再次读取同一版本")["text"],
        &json!("第二版刚改过"),
        "原文更新后，页面还是看到旧的",
    );
}

#[test]
fn errors_have_code() {
    let desk = desktop();
    let main = desk.window("main");
    succeeded(
        invoke(&main, "read_policy", policy(1)).wait("read_policy "),
        "主窗口读取登记过的制度",
    );
    let finance = json!({ "library": "finance", "document": "expense-policy", "version": 2 });
    for (arguments, code) in [
        (finance, "denied"),
        (policy(9), "denied"),
        (policy(7), "read_failed"),
    ] {
        let error = match invoke(&main, "read_policy", arguments.clone()).wait("read_policy ") {
            Err(error) => error,
            Ok(value) => panic!(
                "{arguments} 不该读到内容\n期望：Promise 拒绝，code 是 {code}\n实际：成功返回 {value}"
            ),
        };
        if error["code"] != code || error["message"].as_str().is_none_or(str::is_empty) {
            panic!(
                "{arguments} 的错误信息，页面没法按类型处理\n期望：对象里 code 是 \"{code}\"，message 是给人看的一句话\n实际：{}",
                shown(&error)
            );
        }
    }
}

#[test]
fn windows_have_own_commands() {
    let desk = desktop();
    let (main, history, ghost) = (
        desk.window("main"),
        desk.window("history"),
        desk.extra_window("ghost"),
    );
    succeeded(
        invoke(&main, "read_policy", policy(1)).wait("read_policy "),
        "主窗口读取制度",
    );
    for window in [&main, &history] {
        succeeded(
            invoke(window, "reading_history", json!({})).wait("reading_history "),
            &format!("{} 窗口查看记录", window.label()),
        );
    }
    let listening = invoke(
        &history,
        "plugin:event|listen",
        listen_from_page("policy-read"),
    );
    let id = succeeded(listening.wait("listen "), "记录窗口监听 policy-read");
    let arguments = json!({ "event": "policy-read", "eventId": id });
    let stopped = invoke(&history, "plugin:event|unlisten", arguments).wait("unlisten ");
    succeeded(stopped, "记录窗口取消监听");
    let not_allowed = [
        (&history, "read_policy", policy(1)),
        (&history, "explain_policy", explain("r", 1, 5)),
        (&history, "stop_explaining", json!({ "runId": "r" })),
        (&ghost, "read_policy", policy(1)),
        (&ghost, "reading_history", json!({})),
    ];
    for (window, command, arguments) in not_allowed {
        let reply = invoke(window, command, arguments).wait(command);
        let refused = matches!(&reply, Err(Value::String(text)) if text.contains("not allowed") || text.contains("not found"));
        if !refused {
            panic!(
                "{} 窗口不该能调用 {command}\n期望：Tauri 在进入命令前拒绝\n实际：{}",
                window.label(),
                reply.map_or_else(|error| shown(&error), |value| format!("成功返回 {value}"))
            );
        }
    }
}

/// 读取卡住时，发起调用的线程马上能走，异步工作线程也没有被占满。结束时读取还卡着。
fn blocks_nobody(
    desk: &Desktop,
    command: &str,
    arguments: impl Fn(usize) -> Value,
) -> Vec<Pending> {
    let main = desk.window("main");
    desk.gate.close();
    let (sender, returned) = mpsc::channel();
    let (window, first, name) = (main.clone(), arguments(0), command.to_owned());
    thread::spawn(move || {
        let pending = invoke_here(&window, &name, first);
        let _ = sender.send(pending);
    });
    let Ok(first) = returned.recv_timeout(LIMIT) else {
        panic!(
            "读取卡住时，主线程也跟着卡住，窗口点不动也拖不动\n期望：发起 {command} 后主线程马上返回\n实际：等了 {LIMIT:?}，主线程还停在命令里"
        );
    };

    // 异步运行时默认每个处理器核心一个工作线程，读取比它多，才看得出有没有占满
    let many = more_than_workers();
    let mut waiting = vec![first];
    waiting.extend((1..=many).map(|number| invoke(&main, command, arguments(number))));
    desk.gate.wait_for(many - 8, &waiting);
    let (sender, finished) = mpsc::channel();
    tauri::async_runtime::spawn(async move {
        let _ = sender.send(());
    });
    if finished.recv_timeout(LIMIT).is_err() {
        panic!(
            "{many} 次 {command} 的读取卡住后，别的异步任务也没有线程可用了\n期望：读取在专门跑阻塞工作的线程上等\n实际：等了 {LIMIT:?}，一个空任务都没轮到"
        );
    }
    waiting
}

#[test]
fn slow_read_blocks_nobody() {
    let desk = desktop();
    let main = desk.window("main");
    succeeded(
        invoke(&main, "read_policy", policy(1)).wait("read_policy "),
        "主窗口读取登记过的制度",
    );
    let _release = OpenOnDrop(Arc::clone(&desk.gate));
    let reads = blocks_nobody(&desk, "read_policy", |_| policy(2));
    let history =
        invoke(&main, "reading_history", json!({})).wait("读取还没完成时，reading_history ");
    same(
        &json!(succeeded(history, "查看记录").as_array().map(Vec::len)),
        &json!(1),
        "记录条数不对",
    );
    desk.gate.open();
    for read in reads {
        succeeded(read.wait("read_policy "), "读取恢复后");
    }
}

#[test]
fn slow_explain_blocks_nobody() {
    let desk = desktop();
    let _release = OpenOnDrop(Arc::clone(&desk.gate));
    let runs = blocks_nobody(&desk, "explain_policy", |number| {
        explain(&format!("run-{number}"), 2, number as u32)
    });
    desk.gate.open();
    // 不写任何文字就放下发送端，所有生成随之结束
    let drafts: Vec<_> = runs.iter().map(|run| desk.draft(run)).collect();
    drop(drafts);
    for run in runs {
        succeeded(run.wait("explain_policy "), "读取恢复后");
    }
}

#[test]
fn history_records_success() {
    let desk = desktop();
    let main = desk.window("main");
    let events = desk.events("policy-read");
    let entry = |version: u32| json!({ "library": "travel", "document": "expense-policy", "version": version });
    for version in [1, 2, 9, 7, 2] {
        let _ = invoke(&main, "read_policy", policy(version)).wait("read_policy ");
    }
    let history = invoke(&main, "reading_history", json!({})).wait("reading_history ");
    same(
        &succeeded(history, "查看记录"),
        &json!([entry(2), entry(2), entry(1)]),
        "依次读取第 1、2、9（未登记）、7（文件损坏）、2 版后，记录不对（最近的在前）",
    );
    for version in [1, 2, 2] {
        let event = events.recv_timeout(LIMIT).unwrap_or_else(|_| {
            panic!(
                "读取成功后没有通知其他窗口\n期望：广播 policy-read\n实际：等了 {LIMIT:?} 没有事件"
            )
        });
        same(&event, &entry(version), "policy-read 带的内容不对");
    }
    if let Ok(event) = events.recv_timeout(QUIET) {
        panic!("读取失败也发了通知\n期望：3 次成功对应 3 个事件\n实际：多出 {event}");
    }

    let reads: Vec<_> = (0..40)
        .map(|_| invoke(&main, "read_policy", policy(2)))
        .collect();
    for read in reads {
        succeeded(read.wait("read_policy "), "并发读取");
    }
    let history = invoke(&main, "reading_history", json!({})).wait("reading_history ");
    same(
        &json!(succeeded(history, "查看记录").as_array().map(Vec::len)),
        &json!(43),
        "40 次读取同时完成后，记录条数不对",
    );
}

#[test]
fn explain_streams_in_order() {
    let desk = desktop();
    let main = desk.window("main");
    let running = invoke(&main, "explain_policy", explain("run-1", 2, 5));
    let draft = desk.draft(&running);
    same(
        &desk.message(5, "started"),
        &json!({ "type": "started" }),
        "第一条消息不对",
    );
    // 上一段到了页面才给下一段：攒齐再发的写法会停在这里
    for text in ["每晚", "最高", "650", "元", "。"] {
        draft
            .try_send(text.to_owned())
            .expect("生成方的接收端被提前丢掉了");
        same(
            &desk.message(5, &format!("文字「{text}」一生成就到页面，不等后面的")),
            &json!({ "type": "delta", "text": text }),
            "文字的内容或顺序不对",
        );
    }
    drop(draft);
    same(
        &desk.message(5, "done"),
        &json!({ "type": "done", "version": 2 }),
        "最后一条消息不对",
    );
    succeeded(running.wait("explain_policy "), "说明正常结束时");
    desk.no_more_messages("done 之后");

    let denied = invoke(&main, "explain_policy", explain("run-2", 9, 6)).wait("explain_policy ");
    same(
        &json!(denied.err().map(|error| error["code"].clone())),
        &json!("denied"),
        "为没登记的制度生成说明，应当拒绝",
    );
    desk.no_more_messages("被拒绝后");
}

#[test]
fn stop_releases_generation() {
    let desk = desktop();
    let main = desk.window("main");
    let stop = |run: &str| {
        succeeded(
            invoke(&main, "stop_explaining", json!({ "runId": run })).wait("stop_explaining "),
            "停止生成",
        )
    };
    same(
        &stop("run-1"),
        &json!(false),
        "没有在生成时，停止的返回值不对",
    );

    let running = invoke(&main, "explain_policy", explain("run-1", 2, 5));
    let draft = desk.draft(&running);
    desk.message(5, "started");
    draft.try_send("每晚".to_owned()).unwrap();
    desk.message(5, "第一段文字");
    let again =
        invoke(&main, "explain_policy", explain("run-1", 2, 6)).wait("用同一编号再发起一次 ");
    same(
        &json!(again.err().map(|error| error["code"].clone())),
        &json!("busy"),
        "编号还在用，第二次发起应当拒绝",
    );

    same(
        &stop("run-1"),
        &json!(true),
        "停止正在生成的说明，返回值不对",
    );
    same(
        &desk.message(5, "stopped"),
        &json!({ "type": "stopped" }),
        "停止后的消息不对",
    );
    succeeded(running.wait("停止后 explain_policy "), "停止属于正常结束，");
    released(&draft, "点了停止");
    desk.no_more_messages("停止后");
    same(
        &stop("run-1"),
        &json!(false),
        "已经停掉的编号再停一次，返回值不对",
    );

    // 连着用同一个编号：第一次正常结束以后，第二次照样能开始
    for channel in [7, 8] {
        let next = invoke(&main, "explain_policy", explain("run-1", 1, channel));
        drop(desk.draft(&next));
        desk.message(channel, "同一编号重新开始后的 started");
        desk.message(channel, "同一编号重新开始后的 done");
        succeeded(next.wait("explain_policy "), "同一编号重新开始后");
    }

    // 旧的一次停在发送 stopped 的地方，同编号的下一次这时开始
    let old = invoke(&main, "explain_policy", explain("run-1", 1, 9));
    let draft = desk.draft(&old);
    desk.message(9, "started");
    desk.stopping.close();
    let _release = OpenOnDrop(Arc::clone(&desk.stopping));
    let stopping = invoke(&main, "stop_explaining", json!({ "runId": "run-1" }));
    desk.message(9, "stopped");
    let next = invoke(&main, "explain_policy", explain("run-1", 1, 10));
    let started = desk.draft_or_reply(&next);
    desk.stopping.open();
    succeeded(stopping.wait("stop_explaining "), "停止生成");
    succeeded(old.wait("停止后 explain_policy "), "停止属于正常结束，");
    drop(draft);
    // 停止还没收尾时拒绝新的一次也可以；一旦接受，旧的收尾就不能碰它
    if started.is_ok() && stop("run-1") != json!(true) {
        panic!(
            "旧的说明停下时，把同编号的下一次也从登记里删掉了\n期望：下一次还能被停止，stop_explaining 返回 true\n实际：返回 false，页面再也停不掉它"
        );
    }
}

#[test]
fn closing_window_stops_its_runs() {
    let desk = desktop();
    let main = desk.window("main");
    let running = invoke(&main, "explain_policy", explain("run-1", 2, 5));
    let draft = desk.draft(&running);
    desk.message(5, "started");

    travel_desk::window_closed(desk.handle(), "history");
    thread::sleep(QUIET);
    if draft.try_send("还在写".to_owned()).is_err() {
        panic!(
            "关闭记录窗口，主窗口的说明也停了\n期望：只停关闭的那个窗口发起的\n实际：生成方已经停下"
        );
    }
    same(
        &desk.message(5, "主窗口的下一段文字"),
        &json!({ "type": "delta", "text": "还在写" }),
        "关闭记录窗口后，主窗口收到的内容不对",
    );

    travel_desk::window_closed(desk.handle(), "main");
    released(&draft, "关闭主窗口");
    let _ = running.wait("关闭窗口后 explain_policy ");
}

fn released(draft: &tokio::sync::mpsc::Sender<String>, action: &str) {
    let draft = draft.clone();
    let (sender, closed) = mpsc::channel();
    tauri::async_runtime::spawn(async move {
        draft.closed().await;
        let _ = sender.send(());
    });
    if closed.recv_timeout(LIMIT).is_err() {
        panic!(
            "{action}后，生成方还在继续写\n期望：接收端被丢掉，生成随之停止\n实际：等了 {LIMIT:?}，接收端还在"
        );
    }
}

#[test]
fn bridge_matches_commands() {
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
    let output = std::process::Command::new("node")
        .arg(root.join("tests/bridge.mjs"))
        .arg(root.join("web/bridge.js"))
        .output()
        .unwrap_or_else(|error| {
            panic!("没法运行页面脚本\n期望：命令行里能执行 node\n实际：{error}")
        });
    if !output.status.success() {
        panic!("{}", String::from_utf8_lossy(&output.stderr).trim());
    }
}
