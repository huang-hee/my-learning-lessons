use tokio::sync::oneshot;

async fn label(name: &str) -> &str {
    println!("进入函数体：{name}");
    name
}

#[tokio::main(flavor = "current_thread")]
async fn main() {
    let future = label("直接等待");
    println!("已创建 Future");
    println!("拿到 {}", future.await);

    let (started, seen) = oneshot::channel();
    let task = tokio::spawn(async move {
        let name = label("后台任务").await;
        started.send(()).expect("通知主任务");
        name
    });
    seen.await.expect("等待函数体执行");
    println!("还没 await 任务句柄，函数体已经执行");
    println!("拿到 {}", task.await.expect("等待后台任务"));
}
