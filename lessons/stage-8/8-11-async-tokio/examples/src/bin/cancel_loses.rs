use std::pin::pin;
use tokio::io::{AsyncReadExt, AsyncWriteExt, DuplexStream, duplex};
use tokio::sync::mpsc;

/// 读满 8 个字节。读到一半的内容放在这个 Future 里面。
async fn read_record(stream: &mut DuplexStream) -> String {
    let mut buffer = [0; 8];
    stream.read_exact(&mut buffer).await.expect("读取记录");
    String::from_utf8_lossy(&buffer).into_owned()
}

/// 先到一半内容，再来一次心跳，最后到齐，后面跟着下一条记录。
async fn feed(mut writer: DuplexStream, beat: mpsc::Sender<()>) {
    writer.write_all(b"trav").await.expect("写入前半条");
    tokio::task::yield_now().await;
    beat.send(()).await.expect("发出心跳");
    tokio::task::yield_now().await;
    writer.write_all(b"el-1fina-002").await.expect("写入剩下的");
}

async fn rebuilt_every_round() -> String {
    let (mut reader, writer) = duplex(64);
    let (beat, mut beats) = mpsc::channel(1);
    tokio::spawn(feed(writer, beat));
    loop {
        tokio::select! {
            record = read_record(&mut reader) => return record,
            Some(()) = beats.recv() => println!("  心跳，读到一半的 Future 被丢掉"),
        }
    }
}

async fn kept_across_rounds() -> String {
    let (mut reader, writer) = duplex(64);
    let (beat, mut beats) = mpsc::channel(1);
    tokio::spawn(feed(writer, beat));
    let mut reading = pin!(read_record(&mut reader));
    loop {
        tokio::select! {
            record = &mut reading => return record,
            Some(()) = beats.recv() => println!("  心跳，读取还留着"),
        }
    }
}

#[tokio::main(flavor = "current_thread")]
async fn main() {
    println!("每轮重建：{}", rebuilt_every_round().await);
    println!("跨轮保留：{}", kept_across_rounds().await);
}
