use std::panic::catch_unwind;

struct Report(&'static str);

impl Drop for Report {
    fn drop(&mut self) {
        println!("收起报告：{}", self.0);
    }
}

fn read_policy() {
    let _report = Report("读制度");
    let limit: Option<u32> = None;
    println!("每晚 {}", limit.expect("内置制度应当写着每晚额度"));
}

fn main() {
    let outcome = catch_unwind(|| {
        let _report = Report("核对");
        read_policy();
        println!("这一行不会执行");
    });
    println!("接住了吗：{}", outcome.is_err());
}
