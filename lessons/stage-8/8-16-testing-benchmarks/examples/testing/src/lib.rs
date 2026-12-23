use std::{num::ParseIntError, time::Duration};

/// 住几晚一共能报多少。
///
/// ```
/// assert_eq!(testing_tour::total_limit(3, 650), 1950);
/// ```
///
/// 晚数是 0 说明调用者写错了，直接停下来：
///
/// ```should_panic
/// testing_tour::total_limit(0, 650);
/// ```
pub fn total_limit(nights: u32, nightly: u32) -> u32 {
    assert!(nights > 0, "晚数至少是 1");
    nights * nightly
}

pub fn parse_nights(text: &str) -> Result<u32, ParseIntError> {
    strip_unit(text).parse()
}

/// 私有函数，只有这个文件里的测试能直接调用。
fn strip_unit(text: &str) -> &str {
    text.trim().trim_end_matches('晚')
}

/// 每隔一秒问一次审批结果，第三次才通过。
pub async fn wait_for_approval() -> u32 {
    let mut asked = 1;
    while asked < 3 {
        tokio::time::sleep(Duration::from_secs(1)).await;
        asked += 1;
    }
    asked
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strips_the_unit() {
        let text = strip_unit(" 3晚 ");
        println!("去掉单位后是 {text:?}");
        assert_eq!(text, "3");
    }

    #[test]
    #[should_panic(expected = "晚数至少是 1")]
    fn rejects_zero_nights() {
        total_limit(0, 650);
    }

    #[test]
    fn parses_then_multiplies() -> Result<(), ParseIntError> {
        let nights = parse_nights("2晚")?;
        assert_eq!(total_limit(nights, 500), 1000);
        Ok(())
    }

    #[tokio::test(start_paused = true)]
    async fn waits_for_approval() {
        let start = tokio::time::Instant::now();
        assert_eq!(wait_for_approval().await, 3);
        assert_eq!(start.elapsed(), Duration::from_secs(2));
    }

    #[test]
    #[ignore = "要连真实的审批服务，手工运行"]
    fn asks_the_real_service() {}
}
