//! 判题用的桌面环境：模拟运行时不开窗口，但命令、权限、参数解析走的是 Tauri 自己的代码。

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, TryRecvError};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

use serde_json::{Value, json};
use tauri::ipc::{CallbackFn, InvokeBody, InvokeResponse, InvokeResponseBody};
use tauri::test::{INVOKE_KEY, MockRuntime, mock_builder};
use tauri::webview::InvokeRequest;
use tauri::{App, AppHandle, Listener, Manager, WebviewWindow, WebviewWindowBuilder};
use tokio::sync::mpsc as pieces;
use travel_desk::drafter::Drafter;
use travel_desk::policy::{PolicyDocument, PolicyError, PolicySource};
use travel_desk::{Backend, configure, context};

/// 正常情况几毫秒就有结果，留足余量给很忙的机器。
pub const LIMIT: Duration = Duration::from_secs(8);
/// 证明「没有发生」时等多久。
pub const QUIET: Duration = Duration::from_millis(200);

pub type Reply = Result<Value, Value>;

// ---------- 可以随时卡住的制度来源 ----------

#[derive(Default)]
pub struct Gate {
    closed: Mutex<bool>,
    changed: Condvar,
    waiting: AtomicUsize,
}

/// 还没有结果的读取，超过这个数就把默认的异步工作线程占满了。
pub fn more_than_workers() -> usize {
    std::thread::available_parallelism().map_or(8, usize::from) + 8
}

impl Gate {
    pub fn close(&self) {
        *self.closed.lock().unwrap() = true;
    }

    pub fn open(&self) {
        *self.closed.lock().unwrap() = false;
        self.changed.notify_all();
    }

    /// 等到至少有这么多次读取卡在这里。pending 先有了结果，说明命令没有走到读取。
    pub fn wait_for(&self, count: usize, pending: &[Pending]) {
        let begin = Instant::now();
        loop {
            let arrived = self.waiting.load(Ordering::SeqCst);
            if arrived >= count {
                return;
            }
            for Pending(reply) in pending {
                match reply.try_recv() {
                    Ok(Err(error)) => panic!(
                        "读取没有开始\n期望：命令去调用 PolicySource::read\n实际：页面收到拒绝 {}",
                        shown(&error)
                    ),
                    Ok(Ok(value)) => panic!(
                        "读取没有开始\n期望：命令去调用 PolicySource::read\n实际：命令已经返回 {value}"
                    ),
                    Err(TryRecvError::Disconnected) => panic!("{}", vanished("命令")),
                    Err(TryRecvError::Empty) => {}
                }
            }
            assert!(
                begin.elapsed() < LIMIT,
                "读取没有开始\n期望：至少 {count} 次读取进入 PolicySource::read\n实际：只有 {arrived} 次"
            );
            std::thread::sleep(Duration::from_millis(5));
        }
    }

    fn pass(&self) {
        let mut closed = self.closed.lock().unwrap();
        self.waiting.fetch_add(1, Ordering::SeqCst);
        while *closed {
            closed = self.changed.wait(closed).unwrap();
        }
        self.waiting.fetch_sub(1, Ordering::SeqCst);
    }
}

/// 离开作用域一定放行，判题失败时也不留下卡住的线程。
pub struct OpenOnDrop(pub Arc<Gate>);

impl Drop for OpenOnDrop {
    fn drop(&mut self) {
        self.0.open();
    }
}

struct TestSource {
    gate: Arc<Gate>,
    texts: Arc<Mutex<[String; 2]>>,
}

impl PolicySource for TestSource {
    fn read(
        &self,
        library: &str,
        document: &str,
        version: u32,
    ) -> Result<PolicyDocument, PolicyError> {
        self.gate.pass();
        let text = match (library, document, version) {
            ("travel", "expense-policy", 1 | 2) => {
                self.texts.lock().unwrap()[version as usize - 1].clone()
            }
            ("travel", "expense-policy", 7) => return Err(PolicyError::ReadFailed),
            _ => return Err(PolicyError::Denied),
        };
        Ok(PolicyDocument {
            library: library.into(),
            document: document.into(),
            version,
            text,
        })
    }
}

// ---------- 由判题决定什么时候送出下一段的生成方 ----------

struct TestDrafter(mpsc::Sender<pieces::Sender<String>>);

impl Drafter for TestDrafter {
    fn draft(&self, _policy: &PolicyDocument) -> pieces::Receiver<String> {
        let (sender, receiver) = pieces::channel(64);
        // 只有接收端不在了才会失败，说明用例已经结束。没通过的用例会留下还没跑完的命令，
        // 它们在这里 panic 会把输出混进后面用例的结果
        let _ = self.0.send(sender);
        receiver
    }
}

// ---------- 装好的应用 ----------

pub struct Desktop {
    pub app: App<MockRuntime>,
    pub gate: Arc<Gate>,
    pub texts: Arc<Mutex<[String; 2]>>,
    drafts: Receiver<pieces::Sender<String>>,
    messages: Receiver<(u32, usize, Value)>,
    /// 关上时，发送 stopped 的一方停在 send 里。
    pub stopping: Arc<Gate>,
}

pub fn desktop() -> Desktop {
    let gate = Arc::new(Gate::default());
    let texts = Arc::new(Mutex::new([
        "第一版：每晚 500 元".to_owned(),
        "第二版：每晚 650 元".to_owned(),
    ]));
    let (draft_tx, drafts) = mpsc::channel();
    let backend = Backend {
        source: Arc::new(TestSource {
            gate: Arc::clone(&gate),
            texts: Arc::clone(&texts),
        }),
        drafter: Arc::new(TestDrafter(draft_tx)),
    };
    let (message_tx, messages) = mpsc::channel();
    let stopping = Arc::new(Gate::default());
    let hold = Arc::clone(&stopping);
    let builder = mock_builder().channel_interceptor(move |_, channel, index, body| {
        let value = match body {
            InvokeResponseBody::Json(text) => serde_json::from_str(text).unwrap_or(Value::Null),
            InvokeResponseBody::Raw(_) => json!("二进制数据"),
        };
        let stopped = value["type"] == "stopped";
        let _ = message_tx.send((channel.0, index, value));
        if stopped {
            hold.pass();
        }
        true
    });
    let app = configure(builder, backend)
        .build(context())
        .unwrap_or_else(|error| {
            panic!("应用没有装配成功\n期望：configure 和 context 能建出应用\n实际：{error}")
        });
    // 模拟运行时不进事件循环，配置里的窗口在这里照原样建出来
    for window in app.config().app.windows.clone() {
        WebviewWindowBuilder::from_config(app.handle(), &window)
            .and_then(|builder| builder.build())
            .unwrap_or_else(|error| {
                panic!(
                    "窗口 {} 没有建出来\n期望：按 tauri.conf.json 创建\n实际：{error}",
                    window.label
                )
            });
    }
    Desktop {
        app,
        gate,
        texts,
        drafts,
        messages,
        stopping,
    }
}

impl Desktop {
    pub fn handle(&self) -> &AppHandle<MockRuntime> {
        self.app.handle()
    }

    pub fn window(&self, label: &str) -> WebviewWindow<MockRuntime> {
        self.app.get_webview_window(label).unwrap_or_else(|| {
            panic!("找不到窗口 {label}\n期望：tauri.conf.json 里保留 main 和 history\n实际：没有这个窗口")
        })
    }

    pub fn extra_window(&self, label: &str) -> WebviewWindow<MockRuntime> {
        WebviewWindowBuilder::new(&self.app, label, Default::default())
            .build()
            .unwrap()
    }

    pub fn events(&self, name: &str) -> Receiver<Value> {
        let (sender, receiver) = mpsc::channel();
        self.app.listen_any(name.to_owned(), move |event| {
            let _ = sender.send(serde_json::from_str(event.payload()).unwrap_or(Value::Null));
        });
        receiver
    }

    /// 生成方开始工作后，拿到控制它的发送端。running 先有了结果，说明命令没有走到这一步。
    pub fn draft(&self, running: &Pending) -> pieces::Sender<String> {
        self.draft_or_reply(running).unwrap_or_else(|reply| {
            let reply = reply.map_or_else(
                |error| format!("页面收到拒绝 {}", shown(&error)),
                |value| format!("命令已经返回 {value}"),
            );
            panic!(
                "没有开始生成说明\n期望：explain_policy 读到制度后调用 drafter.draft(&policy)\n实际：还没调用，{reply}"
            )
        })
    }

    pub fn draft_or_reply(&self, running: &Pending) -> Result<pieces::Sender<String>, Reply> {
        let begin = Instant::now();
        while begin.elapsed() < LIMIT {
            if let Ok(draft) = self.drafts.recv_timeout(Duration::from_millis(20)) {
                return Ok(draft);
            }
            match running.0.try_recv() {
                Ok(reply) => return self.drafts.try_recv().map_err(|_| reply),
                Err(TryRecvError::Disconnected) => panic!("{}", vanished("explain_policy ")),
                Err(TryRecvError::Empty) => {}
            }
        }
        panic!(
            "没有开始生成说明\n期望：explain_policy 读到制度后调用 drafter.draft(&policy)\n实际：等了 {LIMIT:?} 还没调用，命令也没有结果"
        )
    }

    /// 页面从 Channel 收到的下一条消息。
    pub fn message(&self, channel: u32, waiting_for: &str) -> Value {
        match self.messages.recv_timeout(LIMIT) {
            Ok((id, _, value)) if id == channel => value,
            Ok((id, _, value)) => {
                panic!(
                    "消息发错了通道\n期望：发到第 {channel} 号 Channel\n实际：第 {id} 号收到 {value}"
                )
            }
            Err(_) => panic!(
                "页面没有等到下一条消息\n期望：{waiting_for}\n实际：等了 {LIMIT:?} 什么都没收到"
            ),
        }
    }

    pub fn no_more_messages(&self, when: &str) {
        if let Ok((_, _, value)) = self.messages.recv_timeout(QUIET) {
            panic!("{when}还在发消息\n期望：不再有新消息\n实际：又收到 {value}");
        }
    }
}

// ---------- 从页面发起调用 ----------

pub struct Pending(Receiver<Reply>);

impl Pending {
    pub fn wait(self, what: &str) -> Reply {
        match self.0.recv_timeout(LIMIT) {
            Ok(reply) => reply,
            Err(RecvTimeoutError::Timeout) => panic!(
                "{what}一直没有结果\n期望：Promise 在合理时间内完成\n实际：等了 {LIMIT:?} 还没完成，命令卡住了"
            ),
            Err(RecvTimeoutError::Disconnected) => panic!("{}", vanished(what)),
        }
    }
}

fn vanished(what: &str) -> String {
    format!(
        "{what}没有返回就结束了\n期望：命令返回 Ok 或 Err\n实际：命令中途 panic，页面的 Promise 永远不会完成"
    )
}

fn request(command: &str, arguments: Value) -> InvokeRequest {
    let url = if cfg!(windows) {
        "http://tauri.localhost"
    } else {
        "tauri://localhost"
    };
    InvokeRequest {
        cmd: command.into(),
        callback: CallbackFn(0),
        error: CallbackFn(1),
        url: url.parse().unwrap(),
        body: InvokeBody::Json(arguments),
        headers: Default::default(),
        invoke_key: INVOKE_KEY.into(),
    }
}

/// 在当前线程发起调用。同步命令会在这个线程上跑完才返回，和真窗口的主线程一样。
pub fn invoke_here(
    window: &WebviewWindow<MockRuntime>,
    command: &str,
    arguments: Value,
) -> Pending {
    let (sender, receiver) = mpsc::channel();
    window.as_ref().clone().on_message(
        request(command, arguments),
        Box::new(move |_, _, response, _, _| {
            let reply = match response {
                InvokeResponse::Ok(InvokeResponseBody::Json(text)) => {
                    Ok(serde_json::from_str(&text).unwrap_or(Value::Null))
                }
                InvokeResponse::Ok(InvokeResponseBody::Raw(_)) => Ok(json!("二进制数据")),
                InvokeResponse::Err(error) => Err(error.0),
            };
            let _ = sender.send(reply);
        }),
    );
    Pending(receiver)
}

/// 另起一个线程发起调用，同步命令卡住时判题还能继续。
pub fn invoke(window: &WebviewWindow<MockRuntime>, command: &str, arguments: Value) -> Pending {
    let (window, command) = (window.clone(), command.to_owned());
    let (sender, receiver) = mpsc::channel();
    std::thread::spawn(move || {
        if let Ok(reply) = invoke_here(&window, &command, arguments).0.recv() {
            let _ = sender.send(reply);
        }
    });
    Pending(receiver)
}

pub fn policy(version: u32) -> Value {
    json!({ "library": "travel", "document": "expense-policy", "version": version })
}

/// 页面里 `listen(name, …)` 发出的调用，target 不填就是 Any。
pub fn listen_from_page(name: &str) -> Value {
    json!({ "event": name, "target": { "kind": "Any" }, "handler": 9 })
}

pub fn explain(run: &str, version: u32, channel: u32) -> Value {
    json!({
        "runId": run,
        "library": "travel",
        "document": "expense-policy",
        "version": version,
        "onEvent": format!("__CHANNEL__:{channel}"),
    })
}

#[track_caller]
pub fn same(actual: &Value, expected: &Value, problem: &str) {
    if actual != expected {
        panic!("{problem}\n期望：{expected}\n实际：{actual}");
    }
}

#[track_caller]
pub fn succeeded(reply: Reply, what: &str) -> Value {
    reply.unwrap_or_else(|error| panic!("{what}被拒绝了\n期望：调用成功\n实际：{}", shown(&error)))
}

/// Tauri 的拒绝说明很长，只留第一行。
pub fn shown(error: &Value) -> String {
    match error.as_str() {
        Some(text) => text.lines().next().unwrap_or_default().to_owned(),
        None => error.to_string(),
    }
}
