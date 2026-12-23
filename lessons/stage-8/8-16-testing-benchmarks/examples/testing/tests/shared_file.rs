use std::{fs, thread, time::Duration};

/// 两个测试用了同一个文件名：写进去，过一会儿再读回来核对。
fn save_and_check(text: &str) {
    let path = std::env::temp_dir().join("testing-tour-report.txt");
    fs::write(&path, text).expect("临时目录可以写入");
    thread::sleep(Duration::from_millis(200));
    let saved = fs::read_to_string(&path).expect("刚写入的文件可以读取");
    assert_eq!(saved, text);
}

#[test]
fn saves_the_travel_report() {
    save_and_check("差旅报告");
}

#[test]
fn saves_the_finance_report() {
    thread::sleep(Duration::from_millis(100));
    save_and_check("财务报告");
}
