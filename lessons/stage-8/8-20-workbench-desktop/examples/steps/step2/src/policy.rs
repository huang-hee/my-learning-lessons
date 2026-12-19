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
    POLICIES
        .iter()
        .copied()
        .find(|row| row.library == library && row.doc_id == document && row.version == version)
        .ok_or(Error::UnknownPolicy)
}
// #endregion identity

// #region requested-versions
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
// #endregion requested-versions

pub fn ask_policy(library: &str, question: &str) -> Result<Answer, Error> {
    let question = question.trim();
    if !(1..=240).contains(&question.chars().count()) {
        return Err(Error::InvalidQuestion);
    }
    if !matches!(library, "travel" | "finance") {
        return Err(Error::UnknownPolicy);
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
        .map(|version| version.parse::<u32>().map_err(|_| Error::UnknownPolicy))
        .transpose()?;
    if let Some(version) = version
        && !POLICIES
            .iter()
            .any(|row| row.library == library && row.version == version)
    {
        return Err(Error::UnknownPolicy);
    }

    let matches = |terms: &[&str]| terms.iter().any(|term| question.contains(term));
    let lodging = matches(&["住宿", "酒店", "过夜", "travel-07"]);
    let deadline = library == "travel" && matches(&["报销期限", "自然日", "多久报销"]);
    let train = library == "travel" && matches(&["高铁", "席别", "二等座", "transport-02"]);
    let expense_version = version.unwrap_or(if library == "travel" { 2 } else { 1 });

    match (lodging, deadline, train) {
        (true, false, false) => {
            let policy = read_policy(library, "expense-policy", expense_version)?;
            let quote = match (policy.library, policy.version) {
                ("travel", 1) => "住宿每晚最高报销 500 元。",
                ("travel", 2) => "住宿每晚最高报销 650 元。",
                ("finance", 1) => "住宿每晚最高报销 450 元。",
                _ => return Err(Error::UnknownPolicy),
            };
            cite(policy, quote)
        }
        (false, true, false) => cite(
            read_policy(library, "expense-policy", expense_version)?,
            "出差结束后 15 个自然日内提交报销。",
        ),
        (false, false, true) => cite(
            read_policy(library, "transport-policy", version.unwrap_or(1))?,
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

// #region citation
fn cite(policy: Policy, quote: &'static str) -> Result<Answer, Error> {
    let (prefix, _) = policy
        .markdown
        .split_once(quote)
        .ok_or(Error::UnknownPolicy)?;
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
// #endregion citation
