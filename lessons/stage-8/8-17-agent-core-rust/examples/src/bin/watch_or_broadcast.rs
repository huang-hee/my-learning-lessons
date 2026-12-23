use tokio::sync::{broadcast, watch};

#[tokio::main(flavor = "current_thread")]
async fn main() {
    // 读得慢的订阅者：提交了 5 次，它才来读第一次
    let (changes, mut seen) = watch::channel(0);
    let (events, mut queue) = broadcast::channel(2);
    for seq in 1..=5 {
        changes.send_replace(seq);
        events.send(seq).expect("queue 还在");
    }

    seen.changed().await.expect("changes 还在");
    println!("watch：醒来一次，看到 {}", *seen.borrow_and_update());
    println!("watch：还有没看过的吗？{:?}", seen.has_changed());
    println!("broadcast：{:?}", queue.recv().await);
    println!("broadcast：{:?}", queue.recv().await);

    // 所有订阅者都走了
    drop((seen, queue));
    println!("send：{:?}", changes.send(6));
    println!("send 之后，新来的看到 {}", *changes.subscribe().borrow());
    changes.send_replace(7);
    println!(
        "send_replace 之后，新来的看到 {}",
        *changes.subscribe().borrow()
    );
}
