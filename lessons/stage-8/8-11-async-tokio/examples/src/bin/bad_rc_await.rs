use std::rc::Rc;

#[tokio::main]
async fn main() {
    let task = tokio::spawn(async {
        let library = Rc::new(String::from("travel"));
        tokio::task::yield_now().await;
        println!("{library}");
    });
    task.await.expect("任务没有 panic");
}
