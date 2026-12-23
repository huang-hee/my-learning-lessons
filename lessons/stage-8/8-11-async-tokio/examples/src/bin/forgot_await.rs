async fn save(policy: &str) {
    println!("已保存 {policy}");
}

#[tokio::main(flavor = "current_thread")]
async fn main() {
    save("expense-policy v2");
    println!("程序结束");
}
