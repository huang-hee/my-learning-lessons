use std::pin::Pin;
use std::task::{Context, Poll};
use std::time::Duration;
use tokio::time::timeout;

struct Countdown {
    left: u32,
    wake: bool,
}

impl Future for Countdown {
    type Output = &'static str;

    fn poll(mut self: Pin<&mut Self>, context: &mut Context<'_>) -> Poll<Self::Output> {
        println!("  poll，还差 {} 次", self.left);
        if self.left == 0 {
            return Poll::Ready("完成");
        }
        self.left -= 1;
        if self.wake {
            context.waker().wake_by_ref();
        }
        Poll::Pending
    }
}

#[tokio::main(flavor = "current_thread")]
async fn main() {
    for wake in [true, false] {
        println!("返回 Pending 前安排唤醒：{wake}");
        let countdown = Countdown { left: 1, wake };
        let finished = tokio::spawn(countdown);
        match timeout(Duration::from_millis(200), finished).await {
            Ok(result) => println!("  {}", result.expect("任务没有 panic")),
            Err(_) => println!("  等了 200 毫秒，没有人再来 poll"),
        }
    }
}
