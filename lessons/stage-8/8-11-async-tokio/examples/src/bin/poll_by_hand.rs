use std::pin::{Pin, pin};
use std::task::{Context, Poll, Waker};

/// 第一次轮询说还没好，第二次交出结果。
struct ReadyOnSecond {
    polled: u32,
}

impl Future for ReadyOnSecond {
    type Output = &'static str;

    fn poll(mut self: Pin<&mut Self>, context: &mut Context<'_>) -> Poll<Self::Output> {
        self.polled += 1;
        println!("  第 {} 次 poll", self.polled);
        if self.polled == 1 {
            context.waker().wake_by_ref();
            return Poll::Pending;
        }
        Poll::Ready("每晚 650 元")
    }
}

async fn answer() -> String {
    println!("  开始执行 answer");
    let limit = ReadyOnSecond { polled: 0 }.await;
    println!("  answer 从 await 处继续");
    format!("差旅 v2：{limit}")
}

fn main() {
    let mut future = pin!(answer());
    println!("Future 已创建，函数体还没执行");
    let mut context = Context::from_waker(Waker::noop());
    for round in 1.. {
        println!("第 {round} 轮");
        match future.as_mut().poll(&mut context) {
            Poll::Pending => println!("  得到 Pending"),
            Poll::Ready(text) => {
                println!("  得到 Ready：{text}");
                break;
            }
        }
    }
}
