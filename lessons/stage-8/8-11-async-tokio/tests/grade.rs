use policy_fetcher::{BatchError, FetchError, PolicyResult, fetch_all, fetch_policy};
use reqwest::Client;
use reqwest::dns::{Name, Resolve, Resolving};
use std::{
    fmt::Debug,
    future::Future,
    num::NonZeroUsize,
    panic::{AssertUnwindSafe, catch_unwind, resume_unwind, set_hook, take_hook},
    path::Path,
    pin::pin,
    sync::{
        Arc, Mutex, MutexGuard, Once, PoisonError,
        atomic::{AtomicBool, Ordering},
        mpsc as thread_channel,
    },
    thread,
    time::Duration,
};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{mpsc, oneshot};
use tokio::task::{JoinError, JoinHandle};

#[derive(Default)]
struct Crashes {
    /// 停在练习代码里的 panic，带位置和原文。
    own: Option<String>,
    /// 停在依赖包里的 panic，位置对学习者没有用，只留原文。
    in_dependency: Option<String>,
}

/// 练习代码 panic 时记下第一处。判题自己的 panic 不记。
static CRASHES: Mutex<Crashes> = Mutex::new(Crashes {
    own: None,
    in_dependency: None,
});

fn crashes() -> MutexGuard<'static, Crashes> {
    CRASHES.lock().unwrap_or_else(PoisonError::into_inner)
}

fn watch_crashes() {
    static HOOK: Once = Once::new();
    HOOK.call_once(|| {
        let previous = take_hook();
        set_hook(Box::new(move |info| {
            let text = info.to_string();
            let text = text.trim_start_matches("panicked at ");
            let file = info.location().map_or("", |place| place.file());
            if Path::new(file).is_absolute() {
                let reason = text.split_once(":\n").map_or(text, |(_, reason)| reason);
                crashes()
                    .in_dependency
                    .get_or_insert_with(|| reason.to_owned());
            } else if !Path::new(file).starts_with("tests") {
                crashes().own.get_or_insert_with(|| text.to_owned());
            }
            previous(info);
        }));
    });
    *crashes() = Crashes::default();
}

/// 判失败。练习代码 panic 过时先说 panic，判题看到的现象多半是它带出来的。
fn fail(context: &str, expected: impl Debug, actual: impl Debug) -> ! {
    let Crashes { own, in_dependency } = std::mem::take(&mut *crashes());
    let title = if own.is_some() {
        "练习代码运行中 panic 了，先看「实际」里标出的那一行"
    } else {
        "练习代码让依赖包 panic 了，先看「实际」里的原文"
    };
    match own.or(in_dependency) {
        Some(crash) => panic!(
            "{title}\n期望：{expected:?}\n实际：{crash}\n\n判题看到的现象：{context}，{actual:?}"
        ),
        None => panic!("{context}\n期望：{expected:?}\n实际：{actual:?}"),
    }
}

/// 原样显示的一段说明，不带引号。
struct Text<'a>(&'a str);

impl Debug for Text<'_> {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str(self.0)
    }
}

/// 运行时没有可以推进的任务、准备挂起线程时，通知等着的一方。
#[derive(Clone, Default)]
struct Idle(Arc<Mutex<Option<oneshot::Sender<()>>>>);

impl Idle {
    fn notify(&self) {
        if let Some(waiting) = self.0.lock().expect("读取运行时空闲信号").take() {
            let _ = waiting.send(());
        }
    }

    /// 等到已经就绪的工作全部处理完。
    async fn next(&self) {
        let (signal, idle) = oneshot::channel();
        *self.0.lock().expect("登记运行时空闲信号") = Some(signal);
        idle.await.expect("等待运行时处理已就绪的工作");
    }
}

/// 判题和练习代码共用一个单线程运行时，它在另一条线程上，这里只负责计时。
/// 练习代码占住线程时，运行时里的计时器也停了，只能从外面发现。
fn run<F: Future<Output = ()>>(check: impl FnOnce(Idle) -> F + Send + 'static) {
    // 已经占住过一次的实现，后面不必每条都等满。
    static BLOCKED_BEFORE: AtomicBool = AtomicBool::new(false);
    let patience = if BLOCKED_BEFORE.load(Ordering::Relaxed) {
        Duration::from_secs(8)
    } else {
        Duration::from_secs(12)
    };

    watch_crashes();
    let (sender, receiver) = thread_channel::channel();
    thread::spawn(move || {
        let idle = Idle::default();
        let on_park = idle.clone();
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .on_thread_park(move || on_park.notify())
            .build()
            .expect("创建判题运行时");
        let result = catch_unwind(AssertUnwindSafe(|| runtime.block_on(check(idle))));
        runtime.shutdown_background();
        let _ = sender.send(result);
    });
    match receiver.recv_timeout(patience) {
        Ok(Ok(())) => {}
        Ok(Err(reason)) => resume_unwind(reason),
        Err(_) => {
            BLOCKED_BEFORE.store(true, Ordering::Relaxed);
            fail(
                "运行时的线程一直被占着，别的任务没有机会执行",
                Text("需要等待时用 .await 让出线程"),
                Text(&format!(
                    "等了 {} 秒线程也没有让出来。可能是两个 .await 之间有阻塞调用，例如 thread::sleep、线程的 join，或者有一直不结束的循环",
                    patience.as_secs()
                )),
            )
        }
    }
}

/// 等满这么久还没有发生，就当它不会发生了。只决定卡住的实现等多久，不参与核对。
const PATIENCE: Duration = Duration::from_secs(5);

/// 在另一条线程上计时，运行时的时钟停住时也有效。不再等它时线程随之退出。
async fn real_time(limit: Duration) {
    let (time_is_up, wait) = oneshot::channel();
    let (_waiting, given_up) = thread_channel::channel::<()>();
    thread::spawn(move || {
        if given_up.recv_timeout(limit) == Err(thread_channel::RecvTimeoutError::Timeout) {
            let _ = time_is_up.send(());
        }
    });
    let _ = wait.await;
}

async fn within<T>(future: impl Future<Output = T>, context: &str, expected: &str) -> T {
    tokio::select! {
        biased;
        value = future => value,
        () = real_time(PATIENCE) => fail(context, Text(expected), Text("等了 5 秒还没有发生")),
    }
}

/// 停住的时钟：计时器不会到期，网络收发、任务唤醒和 spawn_blocking 都照常。
/// 由事件唤醒的批次不受影响；隔一会儿查看一次的批次，下一次查看永远不会到来。
struct StoppedClock {
    // 有阻塞任务在运行时，暂停的时钟不会自动拨快。释放发送端后这个任务结束。
    _hold: thread_channel::Sender<()>,
}

impl StoppedClock {
    async fn new(idle: &Idle) -> Self {
        let (hold, released) = thread_channel::channel::<()>();
        tokio::task::spawn_blocking(move || released.recv());
        tokio::time::pause();
        // 停住之前已经到期的计时器，先让它们处理完。
        for _ in 0..3 {
            tokio::task::yield_now().await;
        }
        tokio::select! {
            biased;
            () = idle.next() => {}
            () = real_time(PATIENCE) => fail(
                "请求都在等响应，没有新的事情发生，批次却一直在运行",
                Text("没有事情可做时挂起，由任务结束或停止信号来唤醒"),
                Text("等了 5 秒，批次没有挂起过"),
            ),
        }
        Self { _hold: hold }
    }

    /// 时钟停住的情况下，等批次返回。
    async fn result_of<T>(self, mut batch: JoinHandle<T>, context: &str, expected: &str) -> T {
        let finished = tokio::select! {
            biased;
            result = &mut batch => Some(result),
            () = real_time(PATIENCE) => None,
        };
        tokio::time::resume();
        if let Some(result) = finished {
            return returned(result);
        }
        let after = tokio::select! {
            biased;
            _ = &mut batch => "时钟恢复之后，批次才返回",
            () = real_time(PATIENCE) => "时钟恢复之后，批次仍没有返回",
        };
        fail(
            context,
            Text(expected),
            Text(&format!(
                "Tokio 的时钟停住 5 秒，计时器都不到期，批次没有返回。{after}"
            )),
        )
    }
}

fn verify<T: Debug + PartialEq>(actual: T, expected: T, hint: &str) {
    if actual != expected {
        fail(hint, expected, actual);
    }
}

async fn listener() -> TcpListener {
    TcpListener::bind("127.0.0.1:0")
        .await
        .unwrap_or_else(|error| {
            panic!("无法启动判题服务\n期望：分配一个临时回环端口\n实际：{error}")
        })
}

fn url(server: &TcpListener, path: &str) -> String {
    format!(
        "http://{}{path}",
        server.local_addr().expect("读取判题端口")
    )
}

fn at_most(count: usize) -> NonZeroUsize {
    NonZeroUsize::new(count).expect("判题使用的上限大于 0")
}

fn client() -> Client {
    Client::builder()
        .no_proxy()
        .build()
        .expect("创建本地客户端")
}

/// 收下一份请求。只建立连接、没有发出请求就断开的不算。
async fn receive(server: &TcpListener) -> (TcpStream, String) {
    loop {
        let (socket, _) = server.accept().await.expect("接收判题连接");
        if let Some(request) = read_request(socket).await {
            return request;
        }
    }
}

async fn read_request(socket: TcpStream) -> Option<(TcpStream, String)> {
    let mut reader = BufReader::new(socket);
    let mut request = String::new();
    loop {
        let mut line = String::new();
        if matches!(reader.read_line(&mut line).await, Ok(0) | Err(_)) {
            return None;
        }
        if line == "\r\n" {
            break;
        }
        if request.is_empty() {
            request = line;
        }
    }
    let mut fields = request.split_whitespace();
    verify(fields.next(), Some("GET"), "抓取制度时请使用 GET");
    let path = fields.next().unwrap_or("").to_owned();
    Some((reader.into_inner(), path))
}

async fn respond(mut socket: TcpStream, status: &str, size: usize, body: &str) {
    write_response(&mut socket, status, size, body).await;
}

/// 客户端可能已经断开，写不进去时不在这里报错，由后面的核对说明。
async fn write_response(socket: &mut TcpStream, status: &str, size: usize, body: &str) {
    let http =
        format!("HTTP/1.1 {status}\r\nContent-Length: {size}\r\nConnection: close\r\n\r\n{body}");
    let _ = socket.write_all(http.as_bytes()).await;
}

/// 等到对方关闭连接。
async fn closed(socket: &mut TcpStream) {
    while !matches!(socket.read(&mut [0; 64]).await, Ok(0) | Err(_)) {}
}

fn task_end(error: &JoinError) -> &'static str {
    if error.is_panic() {
        "任务 panic 了"
    } else {
        "任务被取消了"
    }
}

fn returned<T>(result: Result<T, JoinError>) -> T {
    result.unwrap_or_else(|error| {
        fail(
            "抓取函数没有正常返回",
            Text("用返回值报告抓取结果或错误"),
            Text(task_end(&error)),
        )
    })
}

async fn task_result<T>(task: JoinHandle<T>) -> T {
    returned(task.await)
}

async fn while_pending<T: Debug, U>(
    task: &mut JoinHandle<T>,
    event: impl Future<Output = U>,
    context: &str,
    expected: &str,
) -> U {
    within(
        async {
            tokio::select! {
                event = event => event,
                actual = task => match actual {
                    Ok(result) => fail(
                        context,
                        Text(expected),
                        Text(&format!("函数已经返回 {result:?}")),
                    ),
                    Err(error) => fail(context, Text(expected), Text(task_end(&error))),
                },
            }
        },
        context,
        expected,
    )
    .await
}

async fn one_response(
    path: &str,
    status: &str,
    size: usize,
    body: &str,
) -> Result<String, FetchError> {
    let server = listener().await;
    let target = url(&server, path);
    let client = client();
    let mut fetching = tokio::spawn(async move { fetch_policy(&client, &target).await });
    let (socket, received_path) = while_pending(
        &mut fetching,
        receive(&server),
        "服务端没有收到这次抓取的请求",
        "向指定地址发出 GET",
    )
    .await;
    within(
        async {
            verify(
                received_path.as_str(),
                path,
                "核对构造请求时是否保留了传入的完整路径",
            );
            respond(socket, status, size, body).await;
            task_result(fetching).await
        },
        "响应已经发回，单次抓取还没有结束",
        "读取响应并返回",
    )
    .await
}

#[test]
fn reads_actual_policy_versions() {
    run(|_| async {
        for (path, body) in [
            ("/travel/expense-policy/v1", "差旅补充条款：住宿每晚 500 元"),
            ("/travel/expense-policy/v2", "住宿每晚 650 元，需提交明细"),
            ("/finance/expense-policy/v1", "财务库另行审批"),
        ] {
            verify(
                one_response(path, "200 OK", body.len(), body).await,
                Ok(body.to_owned()),
                "没有返回服务器给出的制度正文，请读取响应体",
            );
        }
    });
}

#[test]
fn reports_non_success_status() {
    run(|_| async {
        for status in ["302 Found", "404 Not Found", "503 Service Unavailable"] {
            let code = status[..3].parse().expect("测试状态码");
            verify(
                one_response("/policy", status, 2, "NO").await,
                Err(FetchError::Http(code)),
                "检查客户端实际收到的响应是否为 2xx，其他最终响应保留原状态码",
            );
        }
    });
}

#[test]
fn reports_failed_body_read() {
    run(|_| async {
        verify(
            one_response("/travel/expense-policy/v2", "200 OK", 120, "正文中断").await,
            Err(FetchError::Transport),
            "成功状态并不能保证下载完正文，读取失败要作为传输错误返回",
        );
    });
}

#[test]
fn overlaps_two_requests_before_replies() {
    run(|idle| async move {
        let server = listener().await;
        let paths = ["/travel/expense-policy/v2", "/finance/expense-policy/v1"];
        let targets = paths.map(|path| url(&server, path));
        let (_send_stop, stop) = oneshot::channel();
        let mut fetching = tokio::spawn(fetch_all(client(), targets.to_vec(), at_most(8), stop));
        let (first, second) = while_pending(
            &mut fetching,
            async { (receive(&server).await, receive(&server).await) },
            "第一份响应未返回时，服务端没有收齐两份请求",
            "先让两份抓取一起进行，再分别等结果",
        )
        .await;
        let mut arrived = [first.1.as_str(), second.1.as_str()];
        arrived.sort_unstable();
        verify(arrived, [paths[1], paths[0]], "并发启动时传错了制度地址");
        let clock = StoppedClock::new(&idle).await;
        for (mut socket, path) in [first, second] {
            write_response(&mut socket, "200 OK", path.len(), &path).await;
            within(
                closed(&mut socket),
                "响应已经发回，连接还没有结束",
                "读完响应的正文",
            )
            .await;
        }
        let result = clock
            .result_of(
                fetching,
                "两份响应都读完了，批次没有返回",
                "由最后一个任务的结束来唤醒，收走结果就返回",
            )
            .await;
        let mut results = result.unwrap_or_else(|error| {
            fail(
                "两份有效响应未汇总",
                Text("返回抓取结果"),
                Err::<(), _>(error),
            )
        });
        results.sort_by(|a, b| a.url.cmp(&b.url));
        let expected = [1, 0].map(|i| PolicyResult {
            url: targets[i].clone(),
            result: Ok(paths[i].to_owned()),
        });
        verify(results, Vec::from(expected), "汇总结果时把正文和地址配对");
    });
}

#[test]
fn keeps_success_and_failure_together() {
    run(|_| async {
        let server = listener().await;
        let good = url(&server, "/travel/expense-policy/v2");
        let missing = url(&server, "/travel/expense-policy/v3");
        let (_send_stop, stop) = oneshot::channel();
        let mut fetching = tokio::spawn(fetch_all(
            client(),
            vec![missing.clone(), good.clone(), good.clone()],
            at_most(8),
            stop,
        ));
        for _ in 0..3 {
            let (socket, path) = while_pending(
                &mut fetching,
                receive(&server),
                "混有失败的批次没有收齐所有输入项",
                "每个输入都独立抓取，同一个地址输入两次也保留两份结果",
            )
            .await;
            if path.ends_with("/v3") {
                respond(socket, "404 Not Found", 0, "").await;
            } else {
                respond(socket, "200 OK", 3, "650").await;
            }
        }
        let result = within(
            task_result(fetching),
            "服务端已发回全部混合响应，批次没有结束",
            "在同一次调用中返回成功和失败",
        )
        .await;
        let mut results = result.unwrap_or_else(|error| {
            fail(
                "单项失败使整个批次失败",
                Text("收集成功项和失败项"),
                Err::<(), _>(error),
            )
        });
        results.sort_by(|a, b| a.url.cmp(&b.url));
        let success = || PolicyResult {
            url: good.clone(),
            result: Ok("650".to_owned()),
        };
        verify(
            results,
            vec![
                success(),
                success(),
                PolicyResult {
                    url: missing,
                    result: Err(FetchError::Http(404)),
                },
            ],
            "每份成功或失败都要关联到对应的输入地址",
        );
    });
}

#[test]
fn empty_batch_finishes() {
    run(|_| async {
        let (_send_stop, stop) = oneshot::channel();
        let result = within(
            task_result(tokio::spawn(fetch_all(
                client(),
                Vec::new(),
                at_most(8),
                stop,
            ))),
            "没有输入却一直在等待",
            "空批次直接返回空结果",
        )
        .await;
        verify(result, Ok(Vec::new()), "空批次无需等待停止信号");
    });
}

async fn held_requests(
    count: usize,
    server: &TcpListener,
    fetching: &mut JoinHandle<Result<Vec<PolicyResult>, BatchError>>,
) -> Vec<TcpStream> {
    let mut sockets = Vec::new();
    for _ in 0..count {
        let (socket, _) = while_pending(
            fetching,
            receive(server),
            "还没发出停止信号，服务端没有收齐请求",
            "先让所有连接进入等待响应的状态",
        )
        .await;
        sockets.push(socket);
    }
    sockets
}

async fn verify_stopped(
    result: impl Future<Output = Result<Vec<PolicyResult>, BatchError>>,
    mut sockets: Vec<TcpStream>,
) {
    within(
        async {
            verify(
                result.await,
                Err(BatchError::Cancelled),
                "区分取消与正常完成",
            );
            for socket in &mut sockets {
                closed(socket).await;
            }
        },
        "收到停止事件后，批次没有结束或仍有连接未释放",
        "返回取消结果，并关闭全部仍在等待响应的连接",
    )
    .await;
}

async fn stop_after_success(idle: Idle) {
    let server = listener().await;
    let (send_stop, stop) = oneshot::channel();
    let urls = ["/ready", "/hold"].map(|path| url(&server, path));
    let mut fetching = tokio::spawn(fetch_all(client(), urls.to_vec(), at_most(8), stop));
    let (first, second) = while_pending(
        &mut fetching,
        async { (receive(&server).await, receive(&server).await) },
        "无法安排首份响应，因为服务端未收齐请求",
        "先启动两份抓取，再让其中一条成功",
    )
    .await;
    let ((mut fast, ready), (slow, hold)) = if first.1 == "/ready" {
        (first, second)
    } else {
        (second, first)
    };
    verify(
        [ready.as_str(), hold.as_str()],
        ["/ready", "/hold"],
        "并发抓取时传错了地址",
    );
    let clock = StoppedClock::new(&idle).await;
    write_response(&mut fast, "200 OK", 2, "OK").await;
    while_pending(
        &mut fetching,
        async {
            closed(&mut fast).await;
            // 连接结束后让单线程运行时先处理已就绪的工作，再发送停止信号。
            idle.next().await;
        },
        "首份成功响应尚未处理",
        "读取已发出的 200 响应，同时继续等待其余抓取",
    )
    .await;
    if send_stop.send(()).is_err() {
        fail(
            "成功抓取一份后停止通道被释放",
            Text("继续监听同一个接收端"),
            Text("无法发送停止信号"),
        );
    }
    let result = clock
        .result_of(
            fetching,
            "停止信号已经发出，批次没有返回",
            "由停止信号来唤醒，取消全部任务，等它们退出就返回",
        )
        .await;
    verify_stopped(std::future::ready(result), vec![slow]).await;
}

struct PendingLookup {
    finish: oneshot::Sender<()>,
    released: oneshot::Receiver<()>,
}

struct HeldDns(mpsc::UnboundedSender<PendingLookup>);

impl Resolve for HeldDns {
    fn resolve(&self, _name: Name) -> Resolving {
        let (finish, wait) = oneshot::channel();
        let (guard, released) = oneshot::channel();
        let _ = self.0.send(PendingLookup { finish, released });
        Box::pin(async move {
            // Sender 的析构发生在解析结束或请求取消时，测试用它观察请求资源的生命周期。
            let _guard = guard;
            let _ = wait.await;
            Err(std::io::Error::other("判题 DNS 没有可用地址").into())
        })
    }
}

async fn stop_after_one_completion() {
    let (observe, mut lookups) = mpsc::unbounded_channel();
    let client = Client::builder()
        .no_proxy()
        .dns_resolver(Arc::new(HeldDns(observe)))
        .build()
        .expect("创建可观察请求生命周期的客户端");
    let (send_stop, stop) = oneshot::channel();
    let urls = [
        "http://first.invalid/policy",
        "http://second.invalid/policy",
    ]
    .map(str::to_owned);
    let mut fetching = pin!(fetch_all(client, urls.to_vec(), at_most(8), stop));
    let (first, second) = within(
        async {
            tokio::select! {
                result = &mut fetching => fail(
                    "批次没有等在途的请求",
                    Text("发起两份抓取，并等它们结束"),
                    Text(&format!("函数已经返回 {result:?}")),
                ),
                requests = async { (lookups.recv().await, lookups.recv().await) } => requests,
            }
        },
        "无法观察两份抓取进入等待",
        "用传入的客户端同时发起两份请求",
    )
    .await;
    let (Some(first), Some(mut second)) = (first, second) else {
        fail(
            "抓取未进入等待",
            Text("两份请求都在进行"),
            Text("客户端已提前释放"),
        );
    };
    if first.finish.send(()).is_err() {
        fail(
            "首份抓取提前结束",
            Text("等到本地解析完成"),
            Text("它的等待已提前释放"),
        );
    }
    within(
        async {
            // 每次唤醒先推进批次，再检查首份请求的完成事件。
            tokio::select! {
                biased;
                result = &mut fetching => fail(
                    "批次在首份抓取完成后提前结束",
                    Text("还在等待第二份抓取"),
                    result,
                ),
                _ = first.released => {},
            }
        },
        "首份抓取没有完成",
        "处理已结束的抓取，并继续等待其余抓取",
    )
    .await;
    if send_stop.send(()).is_err() {
        fail(
            "首份抓取完成后停止通道被释放",
            Text("继续监听同一个接收端"),
            Text("无法发送停止信号"),
        );
    }
    let result = within(
        &mut fetching,
        "首份抓取完成后停止信号未被处理",
        "在其余抓取仍未结束时也能停止",
    )
    .await;
    verify(result, Err(BatchError::Cancelled), "区分取消与正常完成");
    if !matches!(
        second.released.try_recv(),
        Err(oneshot::error::TryRecvError::Closed)
    ) {
        fail(
            "批次返回取消时仍有抓取资源存活",
            Text("等待取消后的任务退出再返回"),
            Text("第二份抓取仍持有等待解析的资源"),
        );
    }
}

#[test]
fn explicit_stop_finishes_with_pending_response() {
    run(|idle| async move {
        for count in [1, 2] {
            let server = listener().await;
            let (send_stop, stop) = oneshot::channel();
            let urls = (0..count).map(|index| url(&server, &format!("/hold-{index}")));
            let mut fetching = tokio::spawn(fetch_all(client(), urls.collect(), at_most(8), stop));
            let sockets = held_requests(count, &server, &mut fetching).await;
            if send_stop.send(()).is_err() {
                fail(
                    "批次尚未收到响应就退出了",
                    Text("仍在监听停止信号"),
                    Text("接收端已释放"),
                );
            }
            verify_stopped(task_result(fetching), sockets).await;
        }
        stop_after_one_completion().await;
        stop_after_success(idle).await;
    });
}

#[test]
fn closing_stop_sender_cleans_up_all_connections() {
    run(|_| async {
        let server = listener().await;
        let (send_stop, stop) = oneshot::channel();
        let urls = ["/hold-a", "/hold-b"].map(|path| url(&server, path));
        let mut fetching = tokio::spawn(fetch_all(client(), urls.to_vec(), at_most(8), stop));
        let sockets = held_requests(2, &server, &mut fetching).await;
        drop(send_stop);
        verify_stopped(task_result(fetching), sockets).await;
    });
}

/// 服务端扣住已到的请求，看有没有超出上限的请求跟着进来。
/// 名额用对了，这段时间一定等不到新请求，机器再忙也不会误判。
async fn verify_no_extra(
    server: &TcpListener,
    patience: Duration,
    context: &str,
    expected: &str,
    actual: &str,
) {
    if tokio::time::timeout(patience, receive(server))
        .await
        .is_ok()
    {
        fail(context, Text(expected), Text(actual));
    }
}

async fn limit_is_kept(limit: usize, total: usize) {
    let server = listener().await;
    let urls: Vec<_> = (0..total)
        .map(|index| url(&server, &format!("/policy-{index}")))
        .collect();
    let (_send_stop, stop) = oneshot::channel();
    let mut fetching = tokio::spawn(fetch_all(client(), urls.clone(), at_most(limit), stop));
    let mut held = Vec::new();
    for replied in 0..total {
        let room = limit.min(total - replied);
        while held.len() < room {
            let request = while_pending(
                &mut fetching,
                receive(&server),
                &format!(
                    "上限 {limit}，共 {total} 个地址。已回复 {replied} 份，在途 {} 份，没有等到下一份请求",
                    held.len()
                ),
                &format!("在途的请求补到 {room} 份"),
            )
            .await;
            held.push(request);
        }
        if replied + held.len() < total {
            let patience = if replied == 0 { 200 } else { 20 };
            verify_no_extra(
                &server,
                Duration::from_millis(patience),
                &format!("上限 {limit}，共 {total} 个地址。服务端还没回复，又收到了新的请求"),
                &format!("同时在途最多 {limit} 份"),
                &format!("同时在途至少 {} 份", limit + 1),
            )
            .await;
        }
        let (mut socket, path) = held.remove(0);
        if replied == 0 {
            // 先发响应头，扣住正文。这份抓取还没做完，名额不能让出来。
            write_response(&mut socket, "200 OK", path.len(), "").await;
            verify_no_extra(
                &server,
                Duration::from_millis(200),
                &format!("上限 {limit}，共 {total} 个地址。第一份只发回了响应头，正文还没发，又收到了新的请求"),
                "读完正文才归还名额",
                "拿到响应头就归还了名额",
            )
            .await;
            let _ = socket.write_all(path.as_bytes()).await;
        } else {
            respond(socket, "200 OK", path.len(), &path).await;
        }
    }
    let result = within(
        task_result(fetching),
        "全部请求都已回复，批次还没有结束",
        "取完全部结果后返回",
    )
    .await;
    let mut results = result.unwrap_or_else(|error| {
        fail(
            "限制了同时进行的数量之后，批次没有正常完成",
            Text("返回抓取结果"),
            Err::<(), _>(error),
        )
    });
    results.sort_by(|a, b| a.url.cmp(&b.url));
    let expected: Vec<_> = urls
        .into_iter()
        .enumerate()
        .map(|(index, url)| PolicyResult {
            url,
            result: Ok(format!("/policy-{index}")),
        })
        .collect();
    verify(results, expected, "限制数量后，每个地址仍各有一份结果");
}

async fn stop_reaches_waiting_items() {
    let server = listener().await;
    let urls: Vec<_> = (0..3)
        .map(|index| url(&server, &format!("/hold-{index}")))
        .collect();
    let (send_stop, stop) = oneshot::channel();
    let mut fetching = tokio::spawn(fetch_all(client(), urls, at_most(1), stop));
    let sockets = held_requests(1, &server, &mut fetching).await;
    let _ = send_stop.send(());
    let result = within(
        task_result(fetching),
        "上限 1，有 2 个地址在排队时发出停止信号，批次没有结束",
        "排队期间也在监听停止信号，返回取消结果",
    )
    .await;
    verify(result, Err(BatchError::Cancelled), "区分取消与正常完成");
    drop(sockets);
    verify_no_extra(
        &server,
        Duration::from_millis(50),
        "停止信号已经发出，排队的地址仍然发起了请求",
        "停止后不再有新请求",
        "服务端又收到一份请求",
    )
    .await;
}

#[test]
fn keeps_in_flight_within_limit() {
    run(|_| async {
        limit_is_kept(1, 3).await;
        limit_is_kept(5, 8).await;
        stop_reaches_waiting_items().await;
    });
}
