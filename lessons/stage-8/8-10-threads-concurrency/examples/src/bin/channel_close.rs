use std::sync::mpsc;

fn main() {
    let (sender, receiver) = mpsc::channel();
    let worker_sender = sender.clone();
    worker_sender.send("核对完成").expect("接收端仍在");
    drop(worker_sender);

    println!("{:?}", receiver.recv());
    println!("原始发送端仍在：{:?}", receiver.try_recv());
    drop(sender);
    println!("发送端都已释放：{:?}", receiver.try_recv());
}
