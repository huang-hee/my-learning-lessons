/// "travel@v2" 拆成库名和版本号。
fn nested(text: &str) -> Option<(&str, u32)> {
    if let Some((library, version)) = text.split_once("@v") {
        if let Ok(version) = version.parse::<u32>() {
            if version > 0 {
                return Some((library, version));
            }
        }
    }
    None
}

fn flat(text: &str) -> Option<(&str, u32)> {
    let Some((library, version)) = text.split_once("@v") else {
        return None;
    };
    let Ok(version @ 1..) = version.parse::<u32>() else {
        return None;
    };
    Some((library, version))
}

fn main() {
    for text in ["travel@v2", "travel", "travel@v0", "travel@vx"] {
        println!("{text}：{:?} {:?}", nested(text), flat(text));
    }

    let mut waiting = vec!["travel@v1", "travel@v2"];
    while let Some(next) = waiting.pop() {
        println!("处理 {next}，还剩 {}", waiting.len());
    }
}
