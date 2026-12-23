use serde::{Deserialize, Serialize};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
#[allow(dead_code)] // 只用来打印
struct Loose {
    doc_id: String,
    #[serde(rename = "kbId")]
    library: String,
    note: Option<String>,
    #[serde(default)]
    tags: Vec<String>,
    #[serde(default = "one_night")]
    nights: u32,
}

fn one_night() -> u32 {
    1
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[allow(dead_code)]
struct Strict {
    doc_id: String,
    note: Option<String>,
}

#[derive(Serialize)]
struct Reply {
    limit: u32,
    note: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    reviewer: Option<String>,
}

fn show<'a, T: Deserialize<'a> + std::fmt::Debug>(json: &'a str) {
    println!("{json}");
    match serde_json::from_str::<T>(json) {
        Ok(value) => println!("  {value:?}"),
        Err(error) => println!("  错误：{error}"),
    }
}

fn main() {
    println!("宽松：缺的补默认值，多的忽略");
    show::<Loose>(r#"{"docId":"expense-policy","kbId":"travel"}"#);
    show::<Loose>(r#"{"docId":"expense-policy","kbId":"travel","note":null,"pinned":true}"#);
    show::<Loose>(r#"{"docId":"expense-policy","kbId":"travel","tags":null}"#);
    println!("严格：多一个字段就拒绝");
    show::<Strict>(r#"{"docId":"expense-policy","ntoe":"写错了字段名"}"#);
    println!("同样的错字，宽松时没有任何提示");
    show::<Loose>(r#"{"docId":"expense-policy","kbId":"travel","ntoe":"写错了字段名"}"#);
    println!("写出：两个 None，写法不同");
    let reply = Reply {
        limit: 650,
        note: None,
        reviewer: None,
    };
    println!("{}", serde_json::json!(reply));
}
