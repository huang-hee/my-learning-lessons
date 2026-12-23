macro_rules! log_twice {
    ($amount:expr) => {{
        println!("将生成每晚 {} 元的规则", $amount);
        $amount
    }};
}

fn main() {
    let mut calls = 0;
    let limit = log_twice!({
        calls += 1;
        650
    });
    println!("限额：{limit}，求值次数：{calls}");
}
