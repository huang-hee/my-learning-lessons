// 这个文件编译成单独的程序，只能用 testing_tour 公开的部分。
use testing_tour::{parse_nights, total_limit};

#[test]
fn quotes_a_trip() {
    let nights = parse_nights("3晚").expect("示例里的晚数是整数");
    assert_eq!(total_limit(nights, 650), 1950);
}
