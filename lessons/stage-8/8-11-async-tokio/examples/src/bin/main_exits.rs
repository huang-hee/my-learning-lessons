use std::time::Duration;

#[tokio::main(flavor = "current_thread")]
async fn main() {
    let _handle = tokio::spawn(async {
        println!("后台任务：开始保存");
        tokio::time::sleep(Duration::from_millis(100)).await;
        println!("后台任务：保存完毕");
    });
    println!("main：已经 spawn");
    tokio::time::sleep(Duration::from_millis(20)).await;
    println!("main：结束");
}
