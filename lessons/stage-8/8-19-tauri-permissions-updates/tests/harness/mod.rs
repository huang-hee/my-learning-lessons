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
use std::time::Duration;

use serde_json::{Value, json};
use tauri::ipc::{CallbackFn, InvokeBody, InvokeResponse, InvokeResponseBody, Origin};
use tauri::test::{INVOKE_KEY, MockRuntime, mock_builder};
use tauri::webview::InvokeRequest;
use tauri::{App, AppHandle, Context, Listener, Manager, WebviewWindow, WebviewWindowBuilder};
use tauri_plugin_updater::Update;
use travel_notes::guard::Guard;
use travel_notes::site::InstallSite;
use travel_notes::{Backend, Limits, configure, context};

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

/// 主窗口调用 restart_app，要真的请求重启。
pub fn restarts(window: &WebviewWindow<MockRuntime>) {
    let before = EXITS.load(Ordering::SeqCst);
    let reply = invoke(window, "restart_app", json!({}))
        .0
        .recv_timeout(LIMIT);
    if EXITS.load(Ordering::SeqCst) == before {
        let seen = match reply {
            Ok(Ok((value, _))) => format!("命令返回 {value}，应用还开着"),
            Ok(Err((error, _))) => format!("页面收到拒绝 {}", shown(&error)),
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

/// 签的是 1.0.5。
pub fn older_package() -> Vec<u8> {
    "差旅笔记 1.0.5 的更新包（判题用，不是真程序）\n".into()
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
    /// 发到一半先停住。
    held: Mutex<bool>,
    changed: Condvar,
    /// 发到一半断开。
    cut: AtomicBool,
    /// 接了连接以后什么都不回。
    silent: AtomicBool,
    /// 后一半一个字节一个字节地慢慢发。
    drip: AtomicBool,
    /// 不说明更新包有多大。
    unsized_package: AtomicBool,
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

    /// None 表示更新服务出故障。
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

    pub fn cut_downloads(&self, cut: bool) {
        self.shelf.cut.store(cut, Ordering::SeqCst);
    }

    pub fn keep_silent(&self, silent: bool) {
        self.shelf.silent.store(silent, Ordering::SeqCst);
        self.shelf.changed.notify_all();
    }

    pub fn drip(&self, drip: bool) {
        self.shelf.drip.store(drip, Ordering::SeqCst);
    }

    pub fn hide_size(&self) {
        self.shelf.unsized_package.store(true, Ordering::SeqCst);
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
    let mut held = shelf.held.lock().unwrap();
    while shelf.silent.load(Ordering::SeqCst) {
        held = shelf.changed.wait(held).unwrap();
    }
    drop(held);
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
    let feed = path.contains("latest.json");
    write!(stream, "HTTP/1.1 200 OK\r\nConnection: close\r\n")?;
    if feed || !shelf.unsized_package.load(Ordering::SeqCst) {
        write!(stream, "Content-Length: {}\r\n", body.len())?;
    }
    stream.write_all(b"\r\n")?;
    if feed {
        return stream.write_all(&body);
    }
    let (first, rest) = body.split_at(body.len() / 2);
    stream.write_all(first)?;
    stream.flush()?;
    if shelf.cut.load(Ordering::SeqCst) {
        return Ok(());
    }
    let mut held = shelf.held.lock().unwrap();
    while *held {
        held = shelf.changed.wait(held).unwrap();
    }
    drop(held);
    let mut slow = rest.iter();
    // 对方断开以后 write 会失败，这里跟着结束
    while shelf.drip.load(Ordering::SeqCst) {
        let Some(byte) = slow.next() else { break };
        stream.write_all(&[*byte])?;
        std::thread::sleep(Duration::from_millis(20));
    }
    let rest = slow.as_slice();
    for chunk in rest.chunks(rest.len().div_ceil(4).max(1)) {
        stream.write_all(chunk)?;
        stream.flush()?;
    }
    let _ = stream.shutdown(std::net::Shutdown::Write);
    let _ = stream.read(&mut [0; 64]);
    Ok(())
}

// ---------- 只做记录的安装动作 ----------

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Step {
    BackUp,
    Install(Vec<u8>),
}

#[derive(Default)]
pub struct TestSite {
    steps: Mutex<Vec<Step>>,
    broken: AtomicBool,
    /// 替换程序时占住了异步工作线程。
    on_worker: AtomicBool,
    /// 替换程序那一刻，启动记录里写的内容。
    recorded: Mutex<String>,
    data: OnceLock<PathBuf>,
}

impl TestSite {
    pub fn break_install(&self, broken: bool) {
        self.broken.store(broken, Ordering::SeqCst);
    }

    pub fn on_worker(&self) -> bool {
        self.on_worker.load(Ordering::SeqCst)
    }

    pub fn recorded(&self) -> String {
        self.recorded.lock().unwrap().clone()
    }

    fn arrive(&self) {
        self.on_worker.fetch_or(on_async_worker(), Ordering::SeqCst);
    }

    pub fn take_steps(&self) -> Vec<Step> {
        std::mem::take(&mut *self.steps.lock().unwrap())
    }

    pub fn installs(&self) -> usize {
        let installed = |step: &&Step| matches!(step, Step::Install(_));
        self.steps.lock().unwrap().iter().filter(installed).count()
    }
}

impl InstallSite for TestSite {
    fn back_up(&self, _kept: &Path) -> io::Result<()> {
        self.arrive();
        self.steps.lock().unwrap().push(Step::BackUp);
        Ok(())
    }

    fn install(&self, _update: &Update, package: &[u8]) -> Result<(), String> {
        self.arrive();
        let record = self.data.get().unwrap().join("update.json");
        *self.recorded.lock().unwrap() = fs::read_to_string(record).unwrap_or_default();
        if self.broken.load(Ordering::SeqCst) {
            return Err("判题让这次安装失败".into());
        }
        let step = Step::Install(package.to_owned());
        self.steps.lock().unwrap().push(step);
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
    pub viewer: BTreeSet<String>,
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
        viewer: of("viewer"),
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
        let name = format!("travel-notes-grade-{}", std::process::id());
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
    /// 应用数据目录。
    pub data: PathBuf,
    pub allowed: Allowed,
    /// 更新设置里打开了的 `dangerous…` 开关。
    pub dangerous: Vec<String>,
    messages: Receiver<(u32, Value)>,
}

/// 长得碰不到的上限。只有专门查上限的那一条会改短其中一项。
pub fn patient() -> Limits {
    Limits {
        check: LIMIT * 6,
        idle: LIMIT * 6,
        download: LIMIT * 6,
        package: 1024 * 1024,
    }
}

pub fn desktop() -> Desktop {
    desktop_with(patient())
}

pub fn desktop_with(limits: Limits) -> Desktop {
    static COUNT: AtomicU32 = AtomicU32::new(0);
    watch_exits();
    home();
    let feed = Feed::start();
    let site = Arc::new(TestSite::default());

    let mut context = context();
    let number = COUNT.fetch_add(1, Ordering::SeqCst);
    context.package_info_mut().version = "1.0.0".parse().unwrap();
    let config = context.config_mut();
    config.identifier = format!("dev.mll.travel-notes.grade{}x{number}", std::process::id());
    // 只换公钥和地址，其他更新设置用学习者自己的
    let updater = config
        .plugins
        .0
        .entry("updater".into())
        .or_insert(json!({}));
    // 判题的更新服务走 http，下面要打开其中一个，先记下学习者自己打开了哪些
    let dangerous = updater
        .as_object()
        .into_iter()
        .flatten()
        .filter(|(name, value)| name.starts_with("dangerous") && **value == json!(true))
        .map(|(name, _)| name.clone())
        .collect();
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
        site: site.clone(),
        limits,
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
    let data = app.path().app_data_dir().unwrap();
    fs::create_dir_all(&data).unwrap();
    site.data.set(data.clone()).unwrap();
    Desktop {
        app,
        feed,
        site,
        data,
        allowed,
        dangerous,
        messages,
    }
}

impl Drop for Desktop {
    fn drop(&mut self) {
        self.feed.drip(false);
        self.feed.keep_silent(false);
        self.feed.resume();
        let _ = fs::remove_dir_all(&self.data);
        // 最后一个用完以后目录是空的，顺手删掉；不空时删不掉，不影响判题
        let _ = fs::remove_dir(home());
    }
}

impl Desktop {
    pub fn handle(&self) -> &AppHandle<MockRuntime> {
        self.app.handle()
    }

    pub fn window(&self, label: &str) -> WebviewWindow<MockRuntime> {
        self.app.get_webview_window(label).unwrap_or_else(|| {
            panic!("找不到窗口 {label}\n期望：tauri.conf.json 里保留 main 和 viewer\n实际：没有这个窗口")
        })
    }

    pub fn extra_window(&self, label: &str) -> WebviewWindow<MockRuntime> {
        WebviewWindowBuilder::new(&self.app, label, Default::default())
            .build()
            .unwrap()
    }

    pub fn guard(&self) -> Guard {
        Guard::new(&self.data)
    }

    pub fn events(&self, name: &str) -> Receiver<Value> {
        let (sender, receiver) = mpsc::channel();
        self.app.listen_any(name.to_owned(), move |event| {
            let _ = sender.send(serde_json::from_str(event.payload()).unwrap_or(Value::Null));
        });
        receiver
    }

    /// 在应用数据目录里放一个文件。
    pub fn put(&self, path: &str, text: &str) -> PathBuf {
        let file = self.data.join(path);
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(&file, text).unwrap();
        file
    }

    /// 主窗口检查一次更新。
    pub fn check(&self) -> Reply {
        invoke(&self.window("main"), "check_update", json!({})).wait("检查更新")
    }

    pub fn start_install(&self, channel: u32) -> Pending {
        let arguments = json!({ "onEvent": format!("__CHANNEL__:{channel}") });
        invoke(&self.window("main"), "install_update", arguments)
    }

    pub fn message(&self, waiting_for: &str) -> (u32, Value) {
        self.messages.recv_timeout(LIMIT).unwrap_or_else(|_| {
            panic!("页面没有等到下一条消息\n期望：{waiting_for}\n实际：等了 {LIMIT:?} 什么都没收到")
        })
    }

    /// 已经送到页面的全部消息。
    pub fn messages(&self) -> Vec<Value> {
        self.messages.try_iter().map(|(_, value)| value).collect()
    }
}

// ---------- 从页面发起调用 ----------

/// 结果，和它是不是在发起调用的线程上给出的。
type Answer = Result<(Value, bool), (Value, bool)>;

pub struct Pending(Receiver<Answer>);

impl Pending {
    pub fn wait(self, what: &str) -> Reply {
        let answer = self.answer(what);
        answer.map(|(value, _)| value).map_err(|(error, _)| error)
    }

    /// 普通 fn 命令在发起调用的线程上做完才返回，真窗口里那就是主线程。
    pub fn wait_off_main(self, what: &str) -> Reply {
        let answer = self.answer(what);
        if let Ok((_, true)) = answer {
            panic!(
                "{what}在主线程上做完，磁盘慢的时候窗口跟着卡住\n期望：命令写成 async\n实际：调用它的线程一直等到写完"
            );
        }
        answer.map(|(value, _)| value).map_err(|(error, _)| error)
    }

    fn answer(self, what: &str) -> Answer {
        match self.0.recv_timeout(LIMIT) {
            Ok(answer) => answer,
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
    invoke_from(LOCAL, window, command, arguments)
}

/// 窗口当前显示的是 url 这个页面时，由它发起调用。
pub fn invoke_from(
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
    std::thread::spawn(move || {
        let caller = std::thread::current().id();
        window.as_ref().clone().on_message(
            request,
            Box::new(move |_, _, response, _, _| {
                let here = std::thread::current().id() == caller;
                let answer = match response {
                    InvokeResponse::Ok(InvokeResponseBody::Json(text)) => {
                        Ok((serde_json::from_str(&text).unwrap_or(Value::Null), here))
                    }
                    InvokeResponse::Ok(InvokeResponseBody::Raw(bytes)) => {
                        Ok((String::from_utf8_lossy(&bytes).into(), here))
                    }
                    InvokeResponse::Err(error) => Err((error.0, here)),
                };
                let _ = sender.send(answer);
            }),
        );
    });
    Pending(receiver)
}

/// 用文件系统插件读一个文件。
pub fn read_file(window: &WebviewWindow<MockRuntime>, path: &Path) -> Reply {
    let arguments = json!({ "path": path });
    invoke(window, "plugin:fs|read_text_file", arguments).wait("读取文件")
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
