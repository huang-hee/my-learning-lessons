use serde::{Deserialize, Serialize};

// 同一个枚举，四种写法只差一行属性。

#[derive(Debug, Serialize, Deserialize)]
enum Default {
    Asked(String),
    Checked { limit: u32 },
    Closed,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(tag = "type")]
enum Tagged {
    Asked(String),
    Checked { limit: u32 },
    Closed,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(tag = "type", content = "data")]
enum Adjacent {
    Asked(String),
    Checked { limit: u32 },
    Closed,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(untagged)]
enum Untagged {
    Asked(String),
    Checked { limit: u32 },
    Closed,
}

fn show<T: Serialize>(name: &str, events: &[T]) {
    println!("{name}");
    for event in events {
        match serde_json::to_string(event) {
            Ok(json) => println!("  {json}"),
            Err(error) => println!("  写不出来：{error}"),
        }
    }
}

fn main() {
    let asked = || "住宿能报多少".to_string();
    show(
        "默认",
        &[
            Default::Asked(asked()),
            Default::Checked { limit: 650 },
            Default::Closed,
        ],
    );
    show(
        "tag",
        &[
            Tagged::Asked(asked()),
            Tagged::Checked { limit: 650 },
            Tagged::Closed,
        ],
    );
    show(
        "tag + content",
        &[
            Adjacent::Asked(asked()),
            Adjacent::Checked { limit: 650 },
            Adjacent::Closed,
        ],
    );
    show(
        "untagged",
        &[
            Untagged::Asked(asked()),
            Untagged::Checked { limit: 650 },
            Untagged::Closed,
        ],
    );

    println!("limit 写成了字符串，两种错误信息");
    let tagged = serde_json::from_str::<Tagged>(r#"{"type":"Checked","limit":"650"}"#);
    let untagged = serde_json::from_str::<Untagged>(r#"{"limit":"650"}"#);
    println!("  tag：{}", tagged.unwrap_err());
    println!("  untagged：{}", untagged.unwrap_err());
}
