use std::{
    sync::mpsc::{Receiver, channel, sync_channel},
    thread,
    time::Duration,
};

fn slow_reader(receiver: Receiver<u32>) {
    for _ in receiver {
        thread::sleep(Duration::from_millis(20));
    }
}

fn main() {
    thread::scope(|scope| {
        let (sender, receiver) = channel();
        scope.spawn(move || slow_reader(receiver));
        (0..50).for_each(|n| sender.send(n).expect("接收端还在"));
        println!("channel：发完 50 条，核对方还没处理完第 1 条");
        drop(sender);
    });

    let (sender, receiver) = sync_channel(2);
    println!("第 1 条：{:?}", sender.try_send(1));
    println!("第 2 条：{:?}", sender.try_send(2));
    println!("第 3 条：{:?}", sender.try_send(3));
    println!("取走 {:?}", receiver.recv());
    println!("再发一次：{:?}", sender.try_send(3));
    drop(receiver);
    println!("没人收了：{:?}", sender.send(4));
}
