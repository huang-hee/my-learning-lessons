use std::{
    collections::HashMap,
    fs::{self, OpenOptions},
    io::{ErrorKind, Write},
    path::PathBuf,
    sync::atomic::{AtomicU64, Ordering},
    time::{SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};

use crate::Error;

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct ReportDraft {
    pub title: String,
    pub body: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
pub struct Report {
    pub id: String,
    pub title: String,
    pub body: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Notice {
    Submitted,
    Unavailable,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct Receipt {
    pub report: Report,
    pub notice: Notice,
}

pub trait Notifier {
    fn report_saved(&self) -> Notice;
}

pub struct FileStore {
    root: PathBuf,
}

impl FileStore {
    pub fn new(root: PathBuf) -> Self {
        Self { root }
    }

    // #region publish
    fn save(&self, report: &Report) -> Result<(), Error> {
        fs::create_dir_all(&self.root).map_err(|_| Error::Storage)?;
        let destination = self.root.join(format!("{}.json", report.id));
        let staging = self.root.join(format!("{}.tmp", report.id));
        let bytes = serde_json::to_vec(report).map_err(|_| Error::Storage)?;
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&staging)
            .map_err(|_| Error::Storage)?;

        let result = file.write_all(&bytes).and_then(|()| file.sync_all());
        drop(file);
        let result = result.and_then(|()| fs::hard_link(&staging, &destination));
        let _ = fs::remove_file(staging);
        result.map_err(|_| Error::Storage)
    }
    // #endregion publish

    pub fn list(&self) -> Result<Vec<Report>, Error> {
        let entries = match fs::read_dir(&self.root) {
            Ok(entries) => entries,
            Err(error) if error.kind() == ErrorKind::NotFound => return Ok(Vec::new()),
            Err(_) => return Err(Error::Storage),
        };
        let mut reports = Vec::new();
        for entry in entries {
            let entry = entry.map_err(|_| Error::Storage)?;
            if !entry.file_type().map_err(|_| Error::Storage)?.is_file() {
                continue;
            }
            let path = entry.path();
            if path.extension().and_then(|ext| ext.to_str()) == Some("json") {
                let bytes = fs::read(&path).map_err(|_| Error::Storage)?;
                reports.push(serde_json::from_slice::<Report>(&bytes).map_err(|_| Error::Storage)?);
            }
        }
        reports.sort_by(|left, right| left.id.cmp(&right.id));
        Ok(reports)
    }
}

pub struct Desktop<N> {
    store: FileStore,
    #[allow(dead_code)]
    notify: N,
    pending: HashMap<String, ReportDraft>,
}

static NEXT_ID: AtomicU64 = AtomicU64::new(0);

fn report_id() -> String {
    let elapsed = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default();
    let seq = NEXT_ID.fetch_add(1, Ordering::Relaxed);
    format!(
        "{:032x}-{:08x}-{:016x}",
        elapsed.as_nanos(),
        std::process::id(),
        seq
    )
}

impl<N: Notifier> Desktop<N> {
    pub fn new(store: FileStore, notify: N) -> Self {
        Self {
            store,
            notify,
            pending: HashMap::new(),
        }
    }

    pub fn reports(&self) -> Result<Vec<Report>, Error> {
        self.store.list()
    }

    pub fn prepare(&mut self, action: &str, draft: ReportDraft) -> Result<String, Error> {
        if action != "save_report" {
            return Err(Error::UnsupportedAction);
        }
        let title = draft.title.trim();
        let body = draft.body.trim();
        if !(1..=100).contains(&title.chars().count())
            || !(1..=2000).contains(&body.chars().count())
        {
            return Err(Error::InvalidReport);
        }
        let id = report_id();
        self.pending.insert(
            id.clone(),
            ReportDraft {
                title: title.into(),
                body: body.into(),
            },
        );
        Ok(id)
    }

    pub fn reject(&mut self, id: &str) -> Result<(), Error> {
        self.pending.remove(id).ok_or(Error::UnknownApproval)?;
        Ok(())
    }

    // #region confirm
    pub fn confirm(&mut self, id: &str) -> Result<Receipt, Error> {
        let draft = self.pending.get(id).ok_or(Error::UnknownApproval)?;
        let report = Report {
            id: id.into(),
            title: draft.title.clone(),
            body: draft.body.clone(),
        };
        self.store.save(&report)?;
        self.pending.remove(id);
        let notice = Notice::Unavailable;
        Ok(Receipt { report, notice })
    }
    // #endregion confirm
}
