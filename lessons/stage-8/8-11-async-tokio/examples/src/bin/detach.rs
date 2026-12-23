use tokio::sync::oneshot;

#[tokio::main(flavor = "current_thread")]
async fn main() {
    let (release, wait) = oneshot::channel();
    let (finished, seen) = oneshot::channel();
    let task = tokio::spawn(async move {
        wait.await.expect("等待放行");
        finished.send(()).expect("通知主任务");
    });
    let (send_stop, stop) = oneshot::channel();
    send_stop.send(()).expect("发送停止信号");
    tokio::select! {
        _ = stop => println!("停止分支胜出，任务句柄已被丢弃"),
        _ = task => unreachable!("后台任务还没被放行"),
    }
    release.send(()).expect("放行后台任务");
    seen.await.expect("等待后台任务发来通知");
    println!("后台任务仍然执行到了结尾");
}
