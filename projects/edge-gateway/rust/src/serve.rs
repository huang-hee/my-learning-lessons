//! 监听端口、限制连接占用的资源，并在停机时收尾。axum::serve 不限制连接数，也不限制请求头的
//! 读取时间，而这两样不需要任何凭据就能占用。

use std::{
    io,
    pin::{Pin, pin},
    sync::Arc,
    task::{Context, Poll},
    time::Duration,
};

use axum::{Extension, Router};
use hyper::server::conn::http1;
use hyper_util::{
    rt::{TokioIo, TokioTimer},
    service::TowerToHyperService,
};
use tokio::{
    io::{AsyncRead, AsyncWrite, ReadBuf},
    net::{TcpListener, TcpStream},
    select,
    sync::{OwnedSemaphorePermit, Semaphore, watch},
    time::{sleep, timeout},
};

/// 请求行和请求头合计的上限，超过时返回 431。
const MAX_HEADER_BYTES: usize = 64 * 1024;

#[derive(Clone, Copy)]
pub struct ServeLimits {
    /// 同时打开的连接数，升级为 WebSocket 的也算。
    pub max_connections: usize,
    /// 等一个完整请求头的时间，空闲的长连接也按它关闭。
    pub header_timeout: Duration,
    /// 停机时留给在途请求的时间，到时直接断开。
    pub shutdown_timeout: Duration,
}

/// 停机通知。每条连接持有一份，全部丢弃就说明连接都处理完了。
#[derive(Clone)]
pub struct Stopping(watch::Receiver<bool>);

impl Stopping {
    async fn requested(&mut self) {
        // 出错说明 serve 已经返回，同样当作停机
        let _ = self.0.wait_for(|stopping| *stopping).await;
    }

    /// 执行 `work`，停机时中途放弃。用于没有自然终点的长连接。
    pub async fn interrupt(mut self, work: impl Future<Output = ()>) {
        select! {
            () = work => {}
            () = self.requested() => {}
        }
    }
}

/// 处理连接，直到 `stop` 完成。随后关闭监听端口和空闲连接、断开 WebSocket，给在途请求
/// `shutdown_timeout` 的时间，然后返回。
pub async fn serve(
    listener: TcpListener,
    router: Router,
    limits: ServeLimits,
    stop: impl Future<Output = ()>,
) {
    let (stopping, receiver) = watch::channel(false);
    let stopped = Stopping(receiver);
    let router = router.layer(Extension(stopped.clone()));
    let mut stop = pin!(stop);
    let connections = Arc::new(Semaphore::new(limits.max_connections));
    let mut http = http1::Builder::new();
    http.timer(TokioTimer::new())
        .header_read_timeout(limits.header_timeout)
        .max_buf_size(MAX_HEADER_BYTES);
    let mut full = false;
    loop {
        let accepted = select! {
            () = &mut stop => break,
            accepted = listener.accept() => accepted,
        };
        let stream = match accepted {
            Ok((stream, _)) => stream,
            Err(error) => {
                // 多半是文件描述符用完了，立刻重试只会空转
                eprintln!("接受连接失败：{error}");
                sleep(Duration::from_millis(100)).await;
                continue;
            }
        };
        let Ok(permit) = connections.clone().try_acquire_owned() else {
            if !full {
                eprintln!("连接数到达上限 {}，新连接会被关闭", limits.max_connections);
            }
            full = true;
            continue;
        };
        full = false;
        let connection = http
            .serve_connection(
                TokioIo::new(CountedStream {
                    stream,
                    _permit: permit,
                }),
                TowerToHyperService::new(router.clone()),
            )
            .with_upgrades();
        let mut stopped = stopped.clone();
        tokio::spawn(async move {
            let mut connection = pin!(connection);
            // 连接出错只影响这条连接，常见的是对方提前断开或请求格式不对
            select! {
                _ = connection.as_mut() => return,
                () = stopped.requested() => {}
            }
            // 空闲连接立即关闭，有请求的处理完这一个再关
            connection.as_mut().graceful_shutdown();
            let _ = connection.await;
        });
    }

    drop((listener, router, stopped));
    let open = |connections: &Semaphore| limits.max_connections - connections.available_permits();
    eprintln!(
        "收到停止信号，不再接受新连接，当前有 {} 条连接",
        open(&connections)
    );
    stopping.send_replace(true);
    if timeout(limits.shutdown_timeout, stopping.closed())
        .await
        .is_err()
    {
        eprintln!(
            "停机期限 {} 毫秒已到，断开剩余的 {} 条连接",
            limits.shutdown_timeout.as_millis(),
            open(&connections)
        );
    }
}

/// 占着一个连接名额的套接字。升级为 WebSocket 后套接字会转交出去，名额跟着它，直到真正关闭才归还。
struct CountedStream {
    stream: TcpStream,
    _permit: OwnedSemaphorePermit,
}

impl AsyncRead for CountedStream {
    fn poll_read(
        mut self: Pin<&mut Self>,
        context: &mut Context<'_>,
        buffer: &mut ReadBuf<'_>,
    ) -> Poll<io::Result<()>> {
        Pin::new(&mut self.stream).poll_read(context, buffer)
    }
}

impl AsyncWrite for CountedStream {
    fn poll_write(
        mut self: Pin<&mut Self>,
        context: &mut Context<'_>,
        buffer: &[u8],
    ) -> Poll<io::Result<usize>> {
        Pin::new(&mut self.stream).poll_write(context, buffer)
    }

    fn poll_write_vectored(
        mut self: Pin<&mut Self>,
        context: &mut Context<'_>,
        buffers: &[io::IoSlice<'_>],
    ) -> Poll<io::Result<usize>> {
        Pin::new(&mut self.stream).poll_write_vectored(context, buffers)
    }

    fn is_write_vectored(&self) -> bool {
        self.stream.is_write_vectored()
    }

    fn poll_flush(mut self: Pin<&mut Self>, context: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut self.stream).poll_flush(context)
    }

    fn poll_shutdown(mut self: Pin<&mut Self>, context: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut self.stream).poll_shutdown(context)
    }
}

#[cfg(test)]
mod tests {
    use axum::{extract::Request, http::StatusCode, response::IntoResponse, routing::get};
    use tokio::{
        io::{AsyncReadExt, AsyncWriteExt},
        sync::oneshot,
    };

    use super::*;

    const GET: &str = "GET / HTTP/1.1\r\nhost: edge\r\n\r\n";
    const UPGRADE: &str =
        "GET /upgrade HTTP/1.1\r\nhost: edge\r\nconnection: upgrade\r\nupgrade: test\r\n\r\n";

    struct Edge {
        address: std::net::SocketAddr,
        stop: oneshot::Sender<()>,
        server: tokio::task::JoinHandle<()>,
    }

    async fn start(max_connections: usize) -> Edge {
        let slow = |millis| {
            get(move || async move {
                sleep(Duration::from_millis(millis)).await;
                "ok"
            })
        };
        let router = Router::new()
            .route("/", get(|| async { "ok" }))
            .route("/slow", slow(200))
            .route("/stuck", slow(60_000))
            .route(
                "/upgrade",
                get(|mut request: Request| async move {
                    let stopping = request.extensions().get::<Stopping>().cloned().unwrap();
                    tokio::spawn(stopping.interrupt(async move {
                        if let Ok(upgraded) = hyper::upgrade::on(&mut request).await {
                            let _ = TokioIo::new(upgraded).read(&mut [0]).await;
                        }
                    }));
                    (
                        StatusCode::SWITCHING_PROTOCOLS,
                        [("connection", "upgrade"), ("upgrade", "test")],
                    )
                        .into_response()
                }),
            );
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let limits = ServeLimits {
            max_connections,
            header_timeout: Duration::from_secs(10),
            shutdown_timeout: Duration::from_millis(500),
        };
        let (stop, stopped) = oneshot::channel::<()>();
        let server = tokio::spawn(serve(listener, router, limits, async {
            // 发送端丢弃不算停机，只有主动发送才算
            if stopped.await.is_err() {
                std::future::pending().await
            }
        }));
        Edge {
            address,
            stop,
            server,
        }
    }

    /// 发一个请求，返回响应开头的一段；连接被直接关闭时是空的。
    async fn send(stream: &mut TcpStream, request: &str) -> String {
        let mut buffer = [0; 64];
        if stream.write_all(request.as_bytes()).await.is_err() {
            return String::new();
        }
        let read = timeout(Duration::from_secs(5), stream.read(&mut buffer))
            .await
            .expect("5 秒内应当收到响应或断开");
        String::from_utf8_lossy(&buffer[..read.unwrap_or(0)]).into_owned()
    }

    #[tokio::test]
    async fn upgraded_connection_keeps_its_slot_until_closed() {
        let Edge { address, .. } = start(1).await;
        let mut upgraded = TcpStream::connect(address).await.unwrap();
        assert!(send(&mut upgraded, UPGRADE).await.contains("101"));

        let mut refused = TcpStream::connect(address).await.unwrap();
        assert_eq!(send(&mut refused, GET).await, "");

        drop(upgraded);
        for _ in 0..50 {
            let mut next = TcpStream::connect(address).await.unwrap();
            if send(&mut next, GET).await.contains("200") {
                return;
            }
            sleep(Duration::from_millis(20)).await;
        }
        panic!("升级后的连接关闭后，名额应当归还");
    }

    #[tokio::test]
    async fn shutdown_finishes_requests_and_closes_idle_and_upgraded_connections() {
        let edge = start(10).await;
        let connect = || TcpStream::connect(edge.address);
        let mut fresh = connect().await.unwrap();
        let mut idle = connect().await.unwrap();
        assert!(send(&mut idle, GET).await.contains("200"));
        let mut upgraded = connect().await.unwrap();
        assert!(send(&mut upgraded, UPGRADE).await.contains("101"));
        let mut pending = connect().await.unwrap();
        pending
            .write_all(b"GET /slow HTTP/1.1\r\nhost: edge\r\n\r\n")
            .await
            .unwrap();
        sleep(Duration::from_millis(50)).await;

        edge.stop.send(()).unwrap();
        let limit = Duration::from_millis(100);
        for stream in [&mut fresh, &mut idle, &mut upgraded] {
            let mut rest = Vec::new();
            timeout(limit, stream.read_to_end(&mut rest))
                .await
                .expect("没有在途请求的连接应当立即关闭")
                .unwrap();
        }
        assert!(connect().await.is_err(), "不应当再接受新连接");
        let mut reply = String::new();
        pending.read_to_string(&mut reply).await.unwrap();
        assert!(reply.starts_with("HTTP/1.1 200"), "{reply}");
        timeout(limit, edge.server).await.unwrap().unwrap();
    }

    #[tokio::test]
    async fn shutdown_gives_up_on_requests_that_outlast_the_limit() {
        let edge = start(10).await;
        let mut stuck = TcpStream::connect(edge.address).await.unwrap();
        stuck
            .write_all(b"GET /stuck HTTP/1.1\r\nhost: edge\r\n\r\n")
            .await
            .unwrap();
        sleep(Duration::from_millis(50)).await;
        edge.stop.send(()).unwrap();
        timeout(Duration::from_secs(3), edge.server)
            .await
            .expect("到期限后应当返回")
            .unwrap();
    }
}
