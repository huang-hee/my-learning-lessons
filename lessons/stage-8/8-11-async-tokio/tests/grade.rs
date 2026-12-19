use policy_fetcher::{BatchError, FetchError, PolicyResult, fetch_all, fetch_policy};
use reqwest::Client;
use reqwest::dns::{Name, Resolve, Resolving};
use std::{
    future::Future,
    pin::pin,
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{mpsc, oneshot};
use tokio::task::JoinHandle;

fn run(check: impl Future<Output = ()>) {
    tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .expect("创建判题运行时")
        .block_on(check);
}

async fn within<T>(future: impl Future<Output = T>, context: &str, expected: &str) -> T {
    tokio::time::timeout(Duration::from_secs(5), future)
        .await
        .unwrap_or_else(|_| panic!("{context}\n期望：{expected}\n实际：等待达到防挂起时限"))
}

fn verify<T: std::fmt::Debug + PartialEq>(actual: T, expected: T, hint: &str) {
    if actual != expected {
        panic!("{hint}\n期望：{expected:?}\n实际：{actual:?}");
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

fn client() -> Client {
    Client::builder()
        .no_proxy()
        .build()
        .expect("创建本地客户端")
}

async fn receive(server: &TcpListener) -> (TcpStream, String) {
    let (socket, _) = server.accept().await.expect("接收判题连接");
    let mut reader = BufReader::new(socket);
    let mut request = String::new();
    reader.read_line(&mut request).await.expect("读取请求行");
    loop {
        let mut header = String::new();
        let size = reader.read_line(&mut header).await.expect("读取请求头");
        assert_ne!(
            size, 0,
            "请求头没有发完整\n期望：空行结束请求头\n实际：连接已经关闭"
        );
        if header == "\r\n" {
            break;
        }
    }
    let mut fields = request.split_whitespace();
    verify(fields.next(), Some("GET"), "抓取制度时请使用 GET");
    let path = fields.next().unwrap_or("").to_owned();
    (reader.into_inner(), path)
}

async fn respond(mut socket: TcpStream, status: &str, size: usize, body: &str) {
    write_response(&mut socket, status, size, body).await;
}

async fn write_response(socket: &mut TcpStream, status: &str, size: usize, body: &str) {
    let http =
        format!("HTTP/1.1 {status}\r\nContent-Length: {size}\r\nConnection: close\r\n\r\n{body}");
    socket
        .write_all(http.as_bytes())
        .await
        .expect("写入判题响应");
}

async fn task_result<T>(task: JoinHandle<T>) -> T {
    task.await.unwrap_or_else(|_| {
        panic!("抓取函数提前崩溃\n期望：用返回值报告抓取结果或错误\n实际：任务没有返回")
    })
}

async fn while_pending<T: std::fmt::Debug, U>(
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
                    Ok(result) => panic!("{context}\n期望：{expected}\n实际：批次已结束，返回 {result:?}"),
                    Err(_) => panic!("{context}\n期望：{expected}\n实际：抓取任务提前崩溃"),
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
    let fetching = tokio::spawn(async move { fetch_policy(&client, &target).await });
    within(
        async {
            let (socket, received_path) = receive(&server).await;
            verify(
                received_path.as_str(),
                path,
                "核对构造请求时是否保留了传入的完整路径",
            );
            respond(socket, status, size, body).await;
            task_result(fetching).await
        },
        "单次抓取未完成",
        "向指定地址发出 GET，读取本机响应并返回",
    )
    .await
}

#[test]
fn reads_actual_policy_versions() {
    run(async {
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
    run(async {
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
    run(async {
        verify(
            one_response("/travel/expense-policy/v2", "200 OK", 120, "正文中断").await,
            Err(FetchError::Transport),
            "成功状态并不能保证下载完正文，读取失败要作为传输错误返回",
        );
    });
}

#[test]
fn overlaps_two_requests_before_replies() {
    run(async {
        let server = listener().await;
        let paths = ["/travel/expense-policy/v2", "/finance/expense-policy/v1"];
        let targets = paths.map(|path| url(&server, path));
        let (_send_stop, stop) = oneshot::channel();
        let mut fetching = tokio::spawn(fetch_all(client(), targets.to_vec(), stop));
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
        for (socket, path) in [first, second] {
            respond(socket, "200 OK", path.len(), &path).await;
        }
        let result = within(
            task_result(fetching),
            "服务端已回复，批次还没有结束",
            "取完两份结果后返回",
        )
        .await;
        let mut results = result.unwrap_or_else(|error| {
            panic!("两份有效响应未汇总\n期望：返回抓取结果\n实际：{error:?}");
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
    run(async {
        let server = listener().await;
        let good = url(&server, "/travel/expense-policy/v2");
        let missing = url(&server, "/travel/expense-policy/v3");
        let (_send_stop, stop) = oneshot::channel();
        let mut fetching = tokio::spawn(fetch_all(
            client(),
            vec![missing.clone(), good.clone(), good.clone()],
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
            panic!("单项失败使整个批次失败\n期望：收集成功项和失败项\n实际：{error:?}");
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
    run(async {
        let (_send_stop, stop) = oneshot::channel();
        let result = within(
            task_result(tokio::spawn(fetch_all(client(), Vec::new(), stop))),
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
            "停止实验还没开始，因为服务端未收齐请求",
            "先让所有连接进入等待响应的状态",
        )
        .await;
        sockets.push(socket);
    }
    sockets
}

async fn verify_stopped(
    fetching: JoinHandle<Result<Vec<PolicyResult>, BatchError>>,
    mut sockets: Vec<TcpStream>,
) {
    within(
        async {
            let result = task_result(fetching).await;
            verify(result, Err(BatchError::Cancelled), "区分取消与正常完成");
            for socket in &mut sockets {
                verify(
                    socket.read(&mut [0]).await.map_err(|error| error.kind()),
                    Ok(0),
                    "服务端仍有悬挂连接，请取消并收尾全部抓取",
                );
            }
        },
        "收到停止事件后，批次没有结束或仍有连接未释放",
        "返回取消结果，并关闭全部仍在等待响应的连接",
    )
    .await;
}

fn stop_after_success() {
    let next_idle = Arc::new(Mutex::new(None::<oneshot::Sender<()>>));
    let on_park = next_idle.clone();
    tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .on_thread_park(move || {
            if let Some(ready) = on_park.lock().expect("读取运行时空闲信号").take() {
                let _ = ready.send(());
            }
        })
        .build()
        .expect("创建判题运行时")
        .block_on(async {
            let server = listener().await;
            let (send_stop, stop) = oneshot::channel();
            let urls = ["/ready", "/hold"].map(|path| url(&server, path));
            let mut fetching = tokio::spawn(fetch_all(client(), urls.to_vec(), stop));
            let (socket_a, path_a, socket_b, path_b) = while_pending(
                &mut fetching,
                async {
                    let (socket_a, path_a) = receive(&server).await;
                    let (socket_b, path_b) = receive(&server).await;
                    (socket_a, path_a, socket_b, path_b)
                },
                "无法安排首份响应，因为服务端未收齐请求",
                "先启动两份抓取，再让其中一条成功",
            )
            .await;
            let (mut fast, slow, paths) = if path_a == "/ready" {
                (socket_a, socket_b, [path_a.as_str(), path_b.as_str()])
            } else {
                (socket_b, socket_a, [path_b.as_str(), path_a.as_str()])
            };
            verify(paths, ["/ready", "/hold"], "并发抓取时传错了地址");
            write_response(&mut fast, "200 OK", 2, "OK").await;
            while_pending(
                &mut fetching,
                async {
                    verify(
                        fast.read(&mut [0]).await.map_err(|error| error.kind()),
                        Ok(0),
                        "首份成功响应发送完毕后连接仍未结束",
                    );
                    // 连接结束后让单线程运行时先处理已就绪的工作，再发送停止信号。
                    let (signal, idle) = oneshot::channel();
                    *next_idle.lock().expect("登记运行时空闲信号") = Some(signal);
                    idle.await.expect("等待运行时处理已就绪的工作");
                },
                "首份成功响应尚未处理",
                "读取已发出的 200 响应，同时继续等待其余抓取",
            )
            .await;
            assert!(
                send_stop.send(()).is_ok(),
                "成功抓取一份后停止通道被释放\n期望：继续监听同一个接收端\n实际：无法发送停止信号"
            );
            verify_stopped(fetching, vec![slow]).await;
        });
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
    let mut fetching = pin!(fetch_all(client, urls.to_vec(), stop));
    let (first, second) = within(
        async {
            tokio::select! {
                result = &mut fetching => panic!(
                    "批次未等到在途请求\n期望：发起两份抓取\n实际：{result:?}"
                ),
                requests = async { (lookups.recv().await, lookups.recv().await) } => requests,
            }
        },
        "无法观察两份抓取进入等待",
        "用传入的客户端同时发起两份请求",
    )
    .await;
    let (Some(first), Some(mut second)) = (first, second) else {
        panic!("抓取未进入等待\n期望：两份请求都在进行\n实际：客户端已提前释放");
    };
    assert!(
        first.finish.send(()).is_ok(),
        "首份抓取提前结束\n期望：等到本地解析完成\n实际：它的等待已提前释放"
    );
    within(
        async {
            // 每次唤醒先推进批次，再检查首份请求的完成事件。
            tokio::select! {
                biased;
                result = &mut fetching => panic!(
                    "批次在首份抓取完成后提前结束\n期望：还在等待第二份抓取\n实际：{result:?}"
                ),
                _ = first.released => {},
            }
        },
        "首份抓取没有完成",
        "处理已结束的抓取，并继续等待其余抓取",
    )
    .await;
    assert!(
        send_stop.send(()).is_ok(),
        "首份抓取完成后停止通道被释放\n期望：继续监听同一个接收端\n实际：无法发送停止信号"
    );
    let result = within(
        &mut fetching,
        "首份抓取完成后停止信号未被处理",
        "在其余抓取仍未结束时也能停止",
    )
    .await;
    verify(result, Err(BatchError::Cancelled), "区分取消与正常完成");
    assert!(
        matches!(
            second.released.try_recv(),
            Err(oneshot::error::TryRecvError::Closed)
        ),
        "批次返回取消时仍有抓取资源存活\n期望：等待取消后的任务退出再返回\n实际：第二份抓取仍持有等待解析的资源"
    );
}

#[test]
fn explicit_stop_finishes_with_pending_response() {
    run(async {
        for count in [1, 2] {
            let server = listener().await;
            let (send_stop, stop) = oneshot::channel();
            let urls = (0..count).map(|index| url(&server, &format!("/hold-{index}")));
            let mut fetching = tokio::spawn(fetch_all(client(), urls.collect(), stop));
            let sockets = held_requests(count, &server, &mut fetching).await;
            assert!(
                send_stop.send(()).is_ok(),
                "批次尚未收到响应就退出了\n期望：仍在监听停止信号\n实际：接收端已释放"
            );
            verify_stopped(fetching, sockets).await;
        }
        stop_after_one_completion().await;
    });
    stop_after_success();
}

#[test]
fn closing_stop_sender_cleans_up_all_connections() {
    run(async {
        let server = listener().await;
        let (send_stop, stop) = oneshot::channel();
        let urls = ["/hold-a", "/hold-b"].map(|path| url(&server, path));
        let mut fetching = tokio::spawn(fetch_all(client(), urls.to_vec(), stop));
        let sockets = held_requests(2, &server, &mut fetching).await;
        drop(send_stop);
        verify_stopped(fetching, sockets).await;
    });
}
