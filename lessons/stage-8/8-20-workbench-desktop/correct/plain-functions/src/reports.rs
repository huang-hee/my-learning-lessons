use std::fs;
use std::io;
use std::path::Path;
use std::time::SystemTime;

use serde::{Deserialize, Serialize};

use crate::system::Disk;

#[derive(Debug, Clone, Deserialize)]
#[serde(default)]
#[derive(Default)]
pub struct ReportDraft {
    pub title: String,
    pub body: String,
    pub sources: Vec<String>,
}

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Report {
    pub id: String,
    pub title: String,
    pub body: String,
    pub sources: Vec<String>,
    pub saved_at: u64,
}

const FORBIDDEN: [char; 11] = [
    '\u{2028}', '\u{2029}', '\u{202a}', '\u{202b}', '\u{202c}', '\u{202d}', '\u{202e}', '\u{2066}',
    '\u{2067}', '\u{2068}', '\u{2069}',
];

/// 除了普通换行，还有没有会打乱显示的字符。
fn odd(text: &str) -> bool {
    text.contains(FORBIDDEN) || text.chars().any(|one| one != '\n' && one.is_control())
}

pub fn check(mut draft: ReportDraft) -> Option<ReportDraft> {
    draft.title = draft.title.trim().into();
    draft.body = draft.body.trim().into();
    let size = |text: &String| text.chars().count();
    if odd(&draft.title) || odd(&draft.body) || draft.sources.iter().any(|source| odd(source)) {
        return None;
    }
    if draft.title.is_empty() || size(&draft.title) > 100 {
        return None;
    }
    if draft.body.is_empty()
        || size(&draft.body) > 500
        || draft.body.lines().count() > 12
        || draft.title.contains("\n")
    {
        return None;
    }
    if draft.sources.len() > 5
        || draft
            .sources
            .iter()
            .any(|source| size(source) > 50 || source.contains("\n"))
    {
        return None;
    }
    Some(draft)
}

pub fn list(folder: &Path, disk: &dyn Disk) -> io::Result<(Vec<Report>, usize)> {
    if !folder.exists() {
        return Ok((vec![], 0));
    }
    let mut names: Vec<_> = fs::read_dir(folder)?
        .filter_map(Result::ok)
        .map(|entry| entry.path())
        .collect();
    names.sort();
    let mut damaged = 0;
    let mut reports = vec![];
    for path in names {
        let name = path.to_string_lossy().into_owned();
        if name.ends_with(".json.bad") {
            damaged += 1;
            continue;
        }
        if !name.ends_with(".json") {
            continue;
        }
        match serde_json::from_str::<Report>(&String::from_utf8_lossy(&disk.read(&path)?)) {
            Ok(report) => reports.push(report),
            Err(_) => {
                fs::rename(&path, format!("{name}.bad"))?;
                damaged += 1;
            }
        }
    }
    Ok((reports, damaged))
}

pub fn save(folder: &Path, disk: &dyn Disk, draft: ReportDraft) -> io::Result<Report> {
    fs::create_dir_all(folder)?;
    let time = SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .unwrap();
    let report = Report {
        id: format!("{:020}", time.as_nanos()),
        title: draft.title,
        body: draft.body,
        sources: draft.sources,
        saved_at: time.as_millis() as u64,
    };
    let part = folder.join(format!("writing-{}", report.id));
    match disk.write(&part, serde_json::to_string(&report)?.as_bytes()) {
        Ok(()) => fs::rename(&part, folder.join(format!("{}.json", report.id)))?,
        Err(error) => {
            fs::remove_file(&part)?;
            return Err(error);
        }
    }
    Ok(report)
}
