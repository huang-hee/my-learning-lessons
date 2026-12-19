#![allow(dead_code, unused_imports)]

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
        let _ = report;
        Err(Error::Unimplemented)
    }
    // #endregion publish

    pub fn list(&self) -> Result<Vec<Report>, Error> {
        Ok(Vec::new())
    }
}

pub struct Desktop<N> {
    store: FileStore,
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
        let _ = (action, draft);
        Err(Error::Unimplemented)
    }

    pub fn reject(&mut self, id: &str) -> Result<(), Error> {
        let _ = id;
        Err(Error::Unimplemented)
    }

    // #region confirm
    pub fn confirm(&mut self, id: &str) -> Result<Receipt, Error> {
        let _ = id;
        Err(Error::Unimplemented)
    }
    // #endregion confirm
}
