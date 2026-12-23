use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, TcpStream};

pub async fn receive(listener: &TcpListener) -> (TcpStream, String) {
    let (socket, _) = listener.accept().await.expect("接收本地连接");
    read_request(socket).await
}

/// 读完请求头，交出连接和路径。
pub async fn read_request(socket: TcpStream) -> (TcpStream, String) {
    let mut reader = BufReader::new(socket);
    let mut request = String::new();
    reader.read_line(&mut request).await.expect("读取请求行");
    loop {
        let mut line = String::new();
        let bytes = reader.read_line(&mut line).await.expect("读取请求头");
        assert_ne!(bytes, 0, "请求头提前结束");
        if line == "\r\n" {
            break;
        }
    }
    let path = request.split_whitespace().nth(1).expect("请求路径");
    (reader.into_inner(), path.to_owned())
}

pub async fn respond(mut socket: TcpStream, path: &str) {
    let (status, body) = match path {
        "/travel/expense-policy/v1" => ("200 OK", "每晚 500 元"),
        "/travel/expense-policy/v2" => ("200 OK", "每晚 650 元"),
        "/finance/expense-policy/v1" => ("200 OK", "依财务审批"),
        _ => ("404 Not Found", "找不到制度"),
    };
    let response = format!(
        "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    socket
        .write_all(response.as_bytes())
        .await
        .expect("写入本地响应");
}
