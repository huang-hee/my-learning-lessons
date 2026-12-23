use serde::Serialize;

use crate::error::AppError;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Policy {
    #[serde(rename = "kbId")]
    pub library: &'static str,
    pub doc_id: &'static str,
    pub title: &'static str,
    pub version: u32,
    pub markdown: &'static str,
}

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

fn unknown_policy() -> AppError {
    AppError::new("unknown_policy", "没有登记这份制度的这个版本。")
}

// region identity
/// 库、文档、版本三样都对上，才是要找的那份制度。
pub fn read(library: &str, document: &str, version: u32) -> Result<Policy, AppError> {
    POLICIES
        .iter()
        .copied()
        .find(|row| row.library == library && row.doc_id == document && row.version == version)
        .ok_or_else(unknown_policy)
}
// endregion identity

// region requested-versions
fn requested_versions(question: &str) -> impl Iterator<Item = &str> {
    let word_char = |ch: char| ch.is_ascii_alphanumeric() || ch == '_';
    question.char_indices().filter_map(move |(offset, ch)| {
        let after = &question[offset + ch.len_utf8()..];
        let digits = match ch {
            'v' if !question[..offset].ends_with(word_char) => after,
            '第' => after.trim_start(),
            _ => return None,
        };
        let end = digits
            .find(|ch: char| !ch.is_ascii_digit())
            .unwrap_or(digits.len());
        if end == 0 {
            return None;
        }
        let suffix = &digits[end..];
        let complete = if ch == '第' {
            suffix.trim_start().starts_with('版')
        } else {
            !suffix.starts_with(word_char)
        };
        complete.then(|| digits[..end].trim_start_matches('0'))
    })
}
// endregion requested-versions

/// 按关键词找到唯一的一条规定。找不到依据、或者对得上好几条时拒答。
pub fn ask(library: &str, question: &str) -> Result<Answer, AppError> {
    let question = question.trim();
    if !(1..=240).contains(&question.chars().count()) {
        return Err(AppError::new(
            "invalid_question",
            "提问需要 1 到 240 个字。",
        ));
    }
    if !matches!(library, "travel" | "finance") {
        return Err(unknown_policy());
    }

    let question = question.to_ascii_lowercase();
    let mut versions = requested_versions(&question);
    let requested = versions.next();
    if versions.any(|version| Some(version) != requested) {
        return Ok(Answer::Refused {
            reason: "ambiguous",
        });
    }
    let version = requested
        .map(|version| version.parse::<u32>().map_err(|_| unknown_policy()))
        .transpose()?;
    if let Some(version) = version
        && !POLICIES
            .iter()
            .any(|row| row.library == library && row.version == version)
    {
        return Err(unknown_policy());
    }

    let matches = |terms: &[&str]| terms.iter().any(|term| question.contains(term));
    let lodging = matches(&["住宿", "酒店", "过夜", "travel-07"]);
    let deadline = library == "travel" && matches(&["报销期限", "自然日", "多久报销"]);
    let train = library == "travel" && matches(&["高铁", "席别", "二等座", "transport-02"]);
    let expense_version = version.unwrap_or(if library == "travel" { 2 } else { 1 });

    match (lodging, deadline, train) {
        (true, false, false) => {
            let policy = read(library, "expense-policy", expense_version)?;
            let quote = match (policy.library, policy.version) {
                ("travel", 1) => "住宿每晚最高报销 500 元。",
                ("travel", 2) => "住宿每晚最高报销 650 元。",
                ("finance", 1) => "住宿每晚最高报销 450 元。",
                _ => return Err(unknown_policy()),
            };
            cite(policy, quote)
        }
        (false, true, false) => cite(
            read(library, "expense-policy", expense_version)?,
            "出差结束后 15 个自然日内提交报销。",
        ),
        (false, false, true) => cite(
            read(library, "transport-policy", version.unwrap_or(1))?,
            "高铁只可报销二等座。",
        ),
        (false, false, false) => Ok(Answer::Refused {
            reason: "no_evidence",
        }),
        _ => Ok(Answer::Refused {
            reason: "ambiguous",
        }),
    }
}

// region citation
/// 位置按字符数，不按字节：页面用 Array.from 取出来要和原文一致。
fn cite(policy: Policy, quote: &'static str) -> Result<Answer, AppError> {
    let (prefix, _) = policy
        .markdown
        .split_once(quote)
        .ok_or_else(unknown_policy)?;
    let start = prefix.chars().count();
    Ok(Answer::Answered {
        answer: quote,
        citations: vec![Citation {
            library: policy.library,
            doc_id: policy.doc_id,
            title: policy.title,
            version: policy.version,
            quote,
            start,
            end: start + quote.chars().count(),
        }],
    })
}
// endregion citation
