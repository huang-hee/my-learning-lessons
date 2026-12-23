//! 判题用的桌面环境：模拟运行时不开窗口，更新从本机的 HTTP 服务下载，签名核对用的是插件自己的代码。

use std::cell::Cell;
use std::collections::BTreeSet;
use std::fs;
use std::io::{self, BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError};
use std::sync::{Arc, Condvar, Mutex, Once, OnceLock};
use std::time::{Duration, Instant};

use agent_workbench::reports::{Report, ReportDraft};
use agent_workbench::site::InstallSite;
use agent_workbench::system::{Disk, System};
use agent_workbench::{Backend, Limits, configure, context};
use serde_json::{Value, json};
use tauri::ipc::{CallbackFn, InvokeBody, InvokeResponse, InvokeResponseBody, Origin};
use tauri::test::{INVOKE_KEY, MockRuntime, mock_builder};
use tauri::webview::InvokeRequest;
use tauri::{App, Context, Manager, WebviewWindow, WebviewWindowBuilder};
use tauri_plugin_updater::Update;

/// 正常情况几毫秒就有结果，留足余量给很忙的机器。
pub const LIMIT: Duration = Duration::from_secs(10);
/// 证明「没有发生」时等多久。
pub const QUIET: Duration = Duration::from_millis(200);

pub type Reply = Result<Value, Value>;

// ---------- 模拟运行时没有实现的部分 ----------

/// 应用请求退出或重启的次数。
static EXITS: AtomicU32 = AtomicU32::new(0);

thread_local! {
    static PROBING: Cell<bool> = const { Cell::new(false) };
}

/// 模拟运行时没有实现退出，收到请求就 panic。这里拿它来数请求，不当成练习代码的错误打印出来。
fn watch_exits() {
    static HOOK: Once = Once::new();
    HOOK.call_once(|| {
        let default = std::panic::take_hook();
        std::panic::set_hook(Box::new(move |info| {
            let file = info.location().map_or("", |place| place.file());
            if file.ends_with("mock_runtime.rs") && info.to_string().contains("not implemented") {
                EXITS.fetch_add(1, Ordering::SeqCst);
            } else if !PROBING.get() {
                default(info);
            }
        }));
    });
}

/// 现在是不是在跑异步任务的线程上。
fn on_async_worker() -> bool {
    // 异步工作线程上不允许再 block_on，专门跑阻塞工作的线程上可以，借这一点分辨
    PROBING.set(true);
    let wait = || tauri::async_runtime::block_on(async {});
    let refused = std::panic::catch_unwind(wait).is_err();
    PROBING.set(false);
    refused
}

/// 页面调用 restart_app，要真的请求重启。
pub fn restarts(window: &WebviewWindow<MockRuntime>) {
    let before = EXITS.load(Ordering::SeqCst);
    let reply = invoke(window, "restart_app", json!({}))
        .0
        .recv_timeout(LIMIT);
    if EXITS.load(Ordering::SeqCst) == before {
        let seen = match reply {
            Ok(Ok(value)) => format!("命令返回 {value}，应用还开着"),
            Ok(Err(error)) => format!("页面收到拒绝 {}", shown(&error)),
            Err(_) => "命令没有返回，也没有请求重启".to_owned(),
        };
        panic!("restart_app 没有重启\n期望：调用 request_restart 或 restart\n实际：{seen}");
    }
}

// ---------- 用课程密钥签过名的更新包 ----------

/// 私钥没有留下来，这里只有公钥和签名。
pub fn signature(name: &str) -> String {
    let all: Value = serde_json::from_str(include_str!("../fixtures/signatures.json")).unwrap();
    all[name].as_str().unwrap().to_owned()
}

/// 签的是 1.1.0。
pub fn package() -> Vec<u8> {
    let lines: String = (1..=4000).map(|line| format!("{line}\n")).collect();
    format!("差旅笔记 1.1.0 的更新包（判题用，不是真程序）\n{lines}").into_bytes()
}

// ---------- 更新服务 ----------

#[derive(Clone)]
pub struct Release {
    pub version: String,
    pub package: Vec<u8>,
    pub signature: String,
}

pub fn release(version: &str) -> Release {
    Release {
        version: version.to_owned(),
        package: package(),
        signature: signature("package110"),
    }
}

#[derive(Default)]
struct Shelf {
    release: Mutex<Option<Release>>,
    /// 更新包发到一半先停住。
    held: Mutex<bool>,
    changed: Condvar,
}

pub struct Feed {
    address: String,
    shelf: Arc<Shelf>,
}

impl Feed {
    fn start() -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap().to_string();
        let shelf = Arc::new(Shelf::default());
        let (served, host) = (Arc::clone(&shelf), address.clone());
        std::thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                let (served, host) = (Arc::clone(&served), host.clone());
                std::thread::spawn(move || serve(stream, &served, &host));
            }
        });
        Self { address, shelf }
    }

    pub fn publish(&self, release: Option<Release>) {
        *self.shelf.release.lock().unwrap() = release;
    }

    pub fn hold(&self) {
        *self.shelf.held.lock().unwrap() = true;
    }

    pub fn resume(&self) {
        *self.shelf.held.lock().unwrap() = false;
        self.shelf.changed.notify_all();
    }
}

fn serve(mut stream: TcpStream, shelf: &Shelf, host: &str) -> io::Result<()> {
    let mut reader = BufReader::new(stream.try_clone()?);
    let mut path = String::new();
    reader.read_line(&mut path)?;
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line)? <= 2 {
            break;
        }
    }
    let Some(release) = shelf.release.lock().unwrap().clone() else {
        return stream.write_all(
            b"HTTP/1.1 500 Internal Server Error\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
        );
    };
    let body = if path.contains("latest.json") {
        json!({
            "version": release.version,
            "notes": "修正保存",
            "url": format!("http://{host}/package"),
            "signature": release.signature,
        })
        .to_string()
        .into_bytes()
    } else {
        release.package
    };
    write!(
        stream,
        "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        body.len()
    )?;
    if path.contains("latest.json") {
        return stream.write_all(&body);
    }
    let (first, rest) = body.split_at(body.len() / 2);
    stream.write_all(first)?;
    stream.flush()?;
    let mut held = shelf.held.lock().unwrap();
    while *held {
        held = shelf.changed.wait(held).unwrap();
    }
    drop(held);
    for chunk in rest.chunks(rest.len().div_ceil(4).max(1)) {
        stream.write_all(chunk)?;
        stream.flush()?;
    }
    let _ = stream.shutdown(std::net::Shutdown::Write);
    let _ = stream.read(&mut [0; 64]);
    Ok(())
}

// ---------- 替身：系统确认框、磁盘、安装 ----------

/// 确认框由判题决定什么时候回答、答什么。
pub struct TestSystem {
    asked: Mutex<mpsc::Sender<ReportDraft>>,
    answers: Mutex<Receiver<bool>>,
    /// 发通知时已经在磁盘上的报告编号。
    notified: Mutex<Vec<(String, bool)>>,
    muted: AtomicBool,
    /// 在跑异步任务的线程上等过用户回答。
    on_worker: AtomicBool,
    folder: OnceLock<PathBuf>,
}

impl TestSystem {
    /// 从现在起，通知都交不出去。
    pub fn mute(&self) {
        self.muted.store(true, Ordering::SeqCst);
    }

    /// 每次通知的报告编号，和当时文件在不在。
    pub fn notices(&self) -> Vec<(String, bool)> {
        self.notified.lock().unwrap().clone()
    }

    pub fn on_worker(&self) -> bool {
        self.on_worker.load(Ordering::SeqCst)
    }
}

impl System for TestSystem {
    fn confirm(&self, draft: &ReportDraft) -> bool {
        self.on_worker.fetch_or(on_async_worker(), Ordering::SeqCst);
        let _ = self.asked.lock().unwrap().send(draft.clone());
        // 一直没人回答，多半是命令占住了判题所在的线程，不能永远等下去
        let answers = self.answers.lock().unwrap();
        answers.recv_timeout(LIMIT).unwrap_or(false)
    }

    fn notify(&self, report: &Report) -> bool {
        let folder = self.folder.get().unwrap();
        let there = folder.join(format!("{}.json", report.id)).is_file();
        let mut notified = self.notified.lock().unwrap();
        notified.push((report.id.clone(), there));
        !self.muted.load(Ordering::SeqCst)
    }
}

#[derive(Default, Clone, Copy, PartialEq, Eq)]
pub enum DiskMode {
    #[default]
    Normal,
    /// 写到一半停住，读取也停住，直到换回 Normal。
    Stuck,
    /// 写到一半失败。
    Full,
}

#[derive(Default)]
pub struct TestDisk {
    mode: Mutex<DiskMode>,
    changed: Condvar,
    /// 正停在半路上的读写有几次。
    waiting: AtomicU32,
    /// 在跑异步任务的线程上读写过。
    on_worker: AtomicBool,
}

impl TestDisk {
    pub fn set(&self, mode: DiskMode) {
        *self.mode.lock().unwrap() = mode;
        self.changed.notify_all();
    }

    pub fn wait_for(&self, count: u32, what: &str) {
        let begin = Instant::now();
        while self.waiting.load(Ordering::SeqCst) < count {
            assert!(
                begin.elapsed() < LIMIT,
                "{what}没有经过 Disk\n期望：读写文件都用 backend.disk\n实际：等了 {LIMIT:?} 还没有调用它"
            );
            std::thread::sleep(Duration::from_millis(5));
        }
    }

    pub fn on_worker(&self) -> bool {
        self.on_worker.load(Ordering::SeqCst)
    }

    fn pass(&self) {
        self.on_worker.fetch_or(on_async_worker(), Ordering::SeqCst);
        let mut mode = self.mode.lock().unwrap();
        if *mode != DiskMode::Stuck {
            return;
        }
        self.waiting.fetch_add(1, Ordering::SeqCst);
        let begin = Instant::now();
        while *mode == DiskMode::Stuck && begin.elapsed() < LIMIT {
            mode = self.changed.wait_timeout(mode, LIMIT).unwrap().0;
        }
        self.waiting.fetch_sub(1, Ordering::SeqCst);
    }
}

impl Disk for TestDisk {
    fn read(&self, path: &Path) -> io::Result<Vec<u8>> {
        self.pass();
        fs::read(path)
    }

    fn write(&self, path: &Path, bytes: &[u8]) -> io::Result<()> {
        let half = bytes.len() / 2;
        fs::write(path, &bytes[..half])?;
        if *self.mode.lock().unwrap() == DiskMode::Full {
            return Err(io::Error::other("磁盘满了"));
        }
        self.pass();
        fs::write(path, bytes)
    }
}

/// 只记下装了什么。
#[derive(Default)]
pub struct TestSite(Mutex<Vec<Vec<u8>>>);

impl TestSite {
    pub fn installed(&self) -> Vec<Vec<u8>> {
        self.0.lock().unwrap().clone()
    }
}

impl InstallSite for TestSite {
    fn back_up(&self, _kept: &Path) -> io::Result<()> {
        Ok(())
    }

    fn install(&self, _update: &Update, package: &[u8]) -> Result<(), String> {
        self.0.lock().unwrap().push(package.to_owned());
        Ok(())
    }

    fn restore(&self, _kept: &Path) -> io::Result<()> {
        Ok(())
    }
}

// ---------- 权限 ----------

/// 每个窗口里，应用自带页面能调用的全部命令。由 Tauri 自己的权限检查算出来，和配置写在哪里、怎么排都没有关系。
pub struct Allowed {
    pub main: BTreeSet<String>,
    pub stray: BTreeSet<String>,
}

fn allowed(context: &mut Context<MockRuntime>) -> Allowed {
    let manifests = include_str!(concat!(env!("OUT_DIR"), "/acl-manifests.json"));
    let manifests: Value = serde_json::from_str(manifests).unwrap();
    let mut commands = BTreeSet::new();
    for (plugin, manifest) in manifests.as_object().unwrap() {
        let prefix = match plugin.strip_prefix("core:").unwrap_or(plugin) {
            "__app-acl__" => String::new(),
            name => format!("plugin:{name}|"),
        };
        for permission in manifest["permissions"].as_object().into_iter().flatten() {
            for name in permission.1["commands"]["allow"]
                .as_array()
                .into_iter()
                .flatten()
            {
                commands.insert(format!("{prefix}{}", name.as_str().unwrap()));
            }
        }
    }
    let authority = context.runtime_authority_mut();
    let of = |window: &str| {
        let allow = |command: &&String| {
            let found = authority.resolve_access(command, window, window, &Origin::Local);
            found.is_some()
        };
        commands.iter().filter(allow).cloned().collect()
    };
    Allowed {
        main: of("main"),
        stray: of("stray"),
    }
}

/// 生效的能力里，开放给外部网页的那些。
pub fn opened_to_remote(app: &App<MockRuntime>) -> Vec<String> {
    let files = include_str!(concat!(env!("OUT_DIR"), "/capabilities.json"));
    let files: Value = serde_json::from_str(files).unwrap();
    let listed = json!(app.config().app.security.capabilities);
    let listed = listed.as_array().unwrap();
    let active: Vec<Value> = if listed.is_empty() {
        files.as_object().unwrap().values().cloned().collect()
    } else {
        let find = |entry: &Value| {
            entry
                .as_str()
                .map_or(entry.clone(), |name| files[name].clone())
        };
        listed.iter().map(find).collect()
    };
    let remote = |capability: &Value| {
        let urls = &capability["remote"]["urls"];
        (!urls.is_null()).then(|| format!("{} 开放给 {urls}", capability["identifier"]))
    };
    active.iter().filter_map(remote).collect()
}

// ---------- 装好的应用 ----------

/// 应用数据目录换到临时目录里，不碰学习者自己的数据。
fn home() -> &'static Path {
    static HOME: OnceLock<PathBuf> = OnceLock::new();
    HOME.get_or_init(|| {
        let name = format!("agent-workbench-grade-{}", std::process::id());
        let home = std::env::temp_dir().join(name);
        fs::create_dir_all(&home).unwrap();
        let home = home.canonicalize().unwrap();
        // 判题一开始就设好，此时还没有别的线程在读环境变量
        unsafe {
            std::env::set_var("HOME", &home);
            std::env::set_var("XDG_DATA_HOME", home.join("data"));
            for name in ["NO_PROXY", "no_proxy"] {
                std::env::set_var(name, "127.0.0.1");
            }
        }
        home
    })
}

pub struct Desktop {
    pub app: App<MockRuntime>,
    pub feed: Feed,
    pub site: Arc<TestSite>,
    pub disk: Arc<TestDisk>,
    pub system: Arc<TestSystem>,
    /// 报告应该保存在这里。
    pub folder: PathBuf,
    pub allowed: Allowed,
    asked: Receiver<ReportDraft>,
    answers: Option<mpsc::Sender<bool>>,
    messages: Receiver<(u32, Value)>,
}

pub fn desktop() -> Desktop {
    static COUNT: AtomicU32 = AtomicU32::new(0);
    watch_exits();
    home();
    let feed = Feed::start();
    let site = Arc::new(TestSite::default());
    let disk = Arc::new(TestDisk::default());
    let (asked_tx, asked) = mpsc::channel();
    let (answers, answers_rx) = mpsc::channel();
    let system = Arc::new(TestSystem {
        asked: Mutex::new(asked_tx),
        answers: Mutex::new(answers_rx),
        notified: Mutex::default(),
        muted: AtomicBool::new(false),
        on_worker: AtomicBool::new(false),
        folder: OnceLock::new(),
    });

    let mut context = context();
    let number = COUNT.fetch_add(1, Ordering::SeqCst);
    context.package_info_mut().version = "1.0.0".parse().unwrap();
    let config = context.config_mut();
    config.identifier = format!(
        "dev.mll.agent-workbench.grade{}x{number}",
        std::process::id()
    );
    // 只换公钥和地址，其他更新设置用学习者自己的
    let updater = config
        .plugins
        .0
        .entry("updater".into())
        .or_insert(json!({}));
    updater["pubkey"] = signature("pubkey").into();
    updater["endpoints"] = json!([format!("http://{}/latest.json", feed.address)]);
    updater["dangerousInsecureTransportProtocol"] = true.into();

    let allowed = allowed(&mut context);
    let (sender, messages) = mpsc::channel();
    let builder = mock_builder().channel_interceptor(move |_, channel, _, body| {
        if let InvokeResponseBody::Json(text) = body {
            let _ = sender.send((channel.0, serde_json::from_str(text).unwrap_or(Value::Null)));
        }
        true
    });
    let backend = Backend {
        system: system.clone(),
        disk: disk.clone(),
        site: site.clone(),
        // 只有没有动静的时限改短，判题会让更新服务停在一半
        limits: Limits {
            check: LIMIT * 6,
            idle: Duration::from_secs(1),
            download: LIMIT * 6,
            package: 1024 * 1024,
        },
    };
    let app = configure(builder, backend)
        .build(context)
        .unwrap_or_else(|error| {
            panic!("应用没有装配成功\n期望：configure 和 context 能建出应用\n实际：{error}")
        });
    for window in app.config().app.windows.clone() {
        WebviewWindowBuilder::from_config(app.handle(), &window)
            .and_then(|builder| builder.build())
            .unwrap();
    }
    let folder = app.path().app_local_data_dir().unwrap().join("reports");
    system.folder.set(folder.clone()).unwrap();
    Desktop {
        app,
        feed,
        site,
        disk,
        system,
        folder,
        allowed,
        asked,
        answers: Some(answers),
        messages,
    }
}

impl Drop for Desktop {
    fn drop(&mut self) {
        // 判题中途失败时，也不留下卡住的线程
        self.disk.set(DiskMode::Normal);
        self.feed.resume();
        self.answers.take();
        for data in [
            self.app.path().app_data_dir(),
            self.app.path().app_local_data_dir(),
        ] {
            let _ = fs::remove_dir_all(data.unwrap());
        }
        // 最后一个用完以后目录是空的，顺手删掉；不空时删不掉，不影响判题
        let _ = fs::remove_dir(home());
    }
}

impl Desktop {
    pub fn window(&self) -> WebviewWindow<MockRuntime> {
        self.app.get_webview_window("main").unwrap_or_else(|| {
            panic!("找不到窗口 main\n期望：tauri.conf.json 里保留 main\n实际：没有这个窗口")
        })
    }

    pub fn extra_window(&self, label: &str) -> WebviewWindow<MockRuntime> {
        WebviewWindowBuilder::new(&self.app, label, Default::default())
            .build()
            .unwrap()
    }

    pub fn call(&self, command: &str, arguments: Value) -> Reply {
        invoke(&self.window(), command, arguments).wait(command)
    }

    /// 系统确认框弹出来时，用户看到的内容。
    pub fn dialog(&self) -> ReportDraft {
        self.asked.recv_timeout(LIMIT).unwrap_or_else(|_| {
            panic!("没有请用户确认\n期望：保存之前调用 system.confirm(&draft)\n实际：等了 {LIMIT:?} 还没调用")
        })
    }

    /// 等确认框弹出来。还没弹出命令就结束了的话，返回它的结果。
    pub fn dialog_or_reply(&self, pending: &Pending) -> Result<ReportDraft, Reply> {
        let begin = Instant::now();
        while begin.elapsed() < LIMIT {
            if let Ok(draft) = self.asked.recv_timeout(Duration::from_millis(5)) {
                return Ok(draft);
            }
            if let Ok(reply) = pending.0.try_recv() {
                return Err(reply);
            }
        }
        Ok(self.dialog())
    }

    pub fn no_dialog(&self, when: &str) {
        if let Ok(draft) = self.asked.recv_timeout(QUIET) {
            panic!(
                "{when}不该弹出确认框\n期望：不调用 system.confirm\n实际：弹出了「{}」",
                draft.title
            );
        }
    }

    pub fn answer(&self, save: bool) {
        self.answers.as_ref().unwrap().send(save).unwrap();
    }

    /// 从页面保存一份报告，用户在确认框里点保存。
    pub fn save(&self, title: &str) -> Reply {
        let pending = invoke(&self.window(), "save_report", draft(title));
        self.dialog();
        self.answer(true);
        pending.wait("保存报告")
    }

    /// 报告目录里的文件名，按名称排序。
    pub fn files(&self) -> Vec<String> {
        let entries = fs::read_dir(&self.folder).into_iter().flatten().flatten();
        let mut names: Vec<_> = entries
            .map(|entry| entry.file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        names
    }

    pub fn put(&self, name: &str, bytes: &[u8]) {
        fs::create_dir_all(&self.folder).unwrap();
        fs::write(self.folder.join(name), bytes).unwrap();
    }

    /// 已经送到页面的全部消息。
    pub fn messages(&self) -> Vec<Value> {
        self.messages.try_iter().map(|(_, value)| value).collect()
    }
}

pub fn draft(title: &str) -> Value {
    json!({
        "draft": {
            "title": title,
            "body": "住宿每晚最高报销 650 元。",
            "sources": ["差旅与报销 · 第 2 版"],
        }
    })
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
            Err(RecvTimeoutError::Disconnected) => panic!(
                "{what}没有返回就结束了\n期望：命令返回 Ok 或 Err\n实际：命令中途 panic，页面的 Promise 永远不会完成"
            ),
        }
    }
}

const LOCAL: &str = if cfg!(windows) {
    "http://tauri.localhost"
} else {
    "tauri://localhost"
};

pub fn invoke(window: &WebviewWindow<MockRuntime>, command: &str, arguments: Value) -> Pending {
    send(false, LOCAL, window, command, arguments)
}

/// 在当前线程发起调用。普通命令会在这个线程上跑完才返回，和真窗口的主线程一样。
pub fn invoke_here(
    window: &WebviewWindow<MockRuntime>,
    command: &str,
    arguments: Value,
) -> Pending {
    send(true, LOCAL, window, command, arguments)
}

/// 窗口当前显示的是 url 这个页面时，由它发起调用。
pub fn invoke_from(
    url: &str,
    window: &WebviewWindow<MockRuntime>,
    command: &str,
    arguments: Value,
) -> Pending {
    send(false, url, window, command, arguments)
}

fn send(
    here: bool,
    url: &str,
    window: &WebviewWindow<MockRuntime>,
    command: &str,
    arguments: Value,
) -> Pending {
    let request = InvokeRequest {
        cmd: command.into(),
        callback: CallbackFn(0),
        error: CallbackFn(1),
        url: url.parse().unwrap(),
        body: InvokeBody::Json(arguments),
        headers: Default::default(),
        invoke_key: INVOKE_KEY.into(),
    };
    let window = window.clone();
    let (sender, receiver) = mpsc::channel();
    let send = move || {
        window.as_ref().clone().on_message(
            request,
            Box::new(move |_, _, response, _, _| {
                let reply = match response {
                    InvokeResponse::Ok(InvokeResponseBody::Json(text)) => {
                        Ok(serde_json::from_str(&text).unwrap_or(Value::Null))
                    }
                    InvokeResponse::Ok(InvokeResponseBody::Raw(bytes)) => {
                        Ok(String::from_utf8_lossy(&bytes).into())
                    }
                    InvokeResponse::Err(error) => Err(error.0),
                };
                let _ = sender.send(reply);
            }),
        );
    };
    if here {
        send();
    } else {
        std::thread::spawn(send);
    }
    Pending(receiver)
}

// ---------- 判断结果 ----------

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

/// 自己的命令拒绝时，带着约定好的 code。
#[track_caller]
pub fn refused(reply: Reply, code: &str, what: &str) {
    match reply {
        Err(error) if error["code"] == code && error["message"].is_string() => {}
        Err(error) => panic!(
            "{what}，错误码不对\n期望：code 是 {code}，还有一句 message\n实际：{}",
            shown(&error)
        ),
        Ok(value) => panic!("{what}，却成功了\n期望：拒绝，code 是 {code}\n实际：返回 {value}"),
    }
}

/// 权限没有放行，命令体不会运行。
#[track_caller]
pub fn not_allowed(reply: Reply, who: &str, command: &str) {
    match reply {
        Err(error) if shown(&error).contains("not allowed") => {}
        Err(error) => panic!(
            "{who}调用 {command} 走到了权限检查后面\n期望：没有放行，收到 not allowed\n实际：{}",
            shown(&error)
        ),
        Ok(value) => panic!(
            "{who}不该能调用 {command}\n期望：没有放行，收到 not allowed\n实际：调用成功，返回 {value}"
        ),
    }
}

/// Tauri 的拒绝说明很长，只留第一行。
pub fn shown(error: &Value) -> String {
    match error.as_str() {
        Some(text) => text.lines().next().unwrap_or_default().to_owned(),
        None => error.to_string(),
    }
}
