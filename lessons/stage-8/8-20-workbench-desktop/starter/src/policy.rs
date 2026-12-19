use serde::Serialize;

use crate::Error;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Policy {
    #[serde(rename = "kbId")]
    pub library: &'static str,
    pub doc_id: &'static str,
    pub title: &'static str,
    pub version: u32,
    pub markdown: &'static str,
}

#[allow(dead_code)]
const POLICIES: [Policy; 4] = [
    Policy {
        library: "travel",
        doc_id: "expense-policy",
        title: "差旅与报销",
        version: 1,
        markdown: "# 差旅与报销\n\n## 住宿标准（TRAVEL-07）\n住宿每晚最高报销 500 元。\n\n## 报销期限\n出差结束后 15 个自然日内提交报销。\n",
    },
    Policy {
        library: "travel",
        doc_id: "expense-policy",
        title: "差旅与报销",
        version: 2,
        markdown: "# 差旅与报销 🧳\n\n## 住宿标准（TRAVEL-07）\n住宿每晚最高报销 650 元。\n\n## 报销期限\n出差结束后 15 个自然日内提交报销。\n",
    },
    Policy {
        library: "travel",
        doc_id: "transport-policy",
        title: "差旅交通标准",
        version: 1,
        markdown: "# 差旅交通标准\n\n## 高铁席别（TRANSPORT-02）\n高铁只可报销二等座。\n",
    },
    Policy {
        library: "finance",
        doc_id: "expense-policy",
        title: "财务报销口径",
        version: 1,
        markdown: "# 财务报销口径\n\n## 住宿标准\n住宿每晚最高报销 450 元。\n",
    },
];

#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct Citation {
    #[serde(rename = "kbId")]
    pub library: &'static str,
    pub doc_id: &'static str,
    pub title: &'static str,
    pub version: u32,
    pub quote: &'static str,
    pub start: usize,
    pub end: usize,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum Answer {
    Answered {
        answer: &'static str,
        citations: Vec<Citation>,
    },
    Refused {
        reason: &'static str,
    },
}

// #region identity
pub fn read_policy(library: &str, document: &str, version: u32) -> Result<Policy, Error> {
    let _ = (library, document, version);
    Err(Error::Unimplemented)
}
// #endregion identity

pub fn ask_policy(library: &str, question: &str) -> Result<Answer, Error> {
    let _ = (library, question);
    Err(Error::Unimplemented)
}

// #region citation
#[allow(dead_code)]
fn cite(policy: Policy, quote: &'static str) -> Result<Answer, Error> {
    let _ = (policy, quote);
    Err(Error::Unimplemented)
}
// #endregion citation
