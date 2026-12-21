mod store;

use std::path::Path;

use rusqlite::Connection;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Scope<'a> {
    pub workspace_id: &'a str,
    pub event_id: &'a str,
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Note {
    pub version: i64,
    pub text: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Pending {
    pub key: String,
    pub base_version: i64,
    pub text: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct LocalState {
    pub note: Note,
    pub pending: Option<Pending>,
    pub conflict: Option<Note>,
}

#[derive(Debug)]
pub enum Error {
    Database(rusqlite::Error),
    InvalidText,
    Unresolved,
    StaleResponse,
    NoConflict,
    Unimplemented,
}

impl From<rusqlite::Error> for Error {
    fn from(error: rusqlite::Error) -> Self {
        Self::Database(error)
    }
}

pub struct Desktop {
    db: Connection,
}

impl Desktop {
    pub fn open(app_data_dir: &Path) -> Result<Self, Error> {
        Ok(Self {
            db: store::open(app_data_dir)?,
        })
    }

    // #region 设备编号
    pub fn device_id(&self) -> Result<String, Error> {
        let candidate = uuid::Uuid::new_v4().to_string();
        Ok(store::get_or_create_device(&self.db, &candidate)?)
    }
    // #endregion 设备编号

    // #region 读取缓存
    pub fn read(&self, scope: &Scope<'_>) -> Result<LocalState, Error> {
        Ok(store::load(&self.db, scope)?)
    }
    // #endregion 读取缓存

    // #region 刷新缓存
    pub fn refresh(&mut self, scope: &Scope<'_>, cloud: Note) -> Result<LocalState, Error> {
        store::update(&mut self.db, scope, |state| {
            if state.pending.is_none() && cloud.version >= state.note.version {
                state.note = cloud;
            }
            Ok(())
        })
    }
    // #endregion 刷新缓存

    // #region 创建待发操作
    pub fn save(&mut self, scope: &Scope<'_>, text: &str) -> Result<LocalState, Error> {
        validate_text(text)?;
        store::update(&mut self.db, scope, |state| {
            if state.pending.is_some() {
                return Err(Error::Unresolved);
            }
            state.pending = Some(new_pending(state.note.version, text));
            Ok(())
        })
    }
    // #endregion 创建待发操作

    // #region 确认同步
    pub fn ack(&mut self, scope: &Scope<'_>, key: &str, cloud: Note) -> Result<LocalState, Error> {
        store::update(&mut self.db, scope, |state| {
            let pending = matching_pending(state, key)?;
            if pending.base_version.checked_add(1) != Some(cloud.version)
                || pending.text != cloud.text
                || state.conflict.is_some()
            {
                return Err(Error::StaleResponse);
            }
            state.note = cloud;
            state.pending = None;
            Ok(())
        })
    }
    // #endregion 确认同步

    // #region 保存冲突
    pub fn conflict(
        &mut self,
        scope: &Scope<'_>,
        key: &str,
        cloud: Note,
    ) -> Result<LocalState, Error> {
        store::update(&mut self.db, scope, |state| {
            let pending = matching_pending(state, key)?;
            if cloud.version <= pending.base_version
                || state
                    .conflict
                    .as_ref()
                    .is_some_and(|previous| cloud.version < previous.version)
            {
                return Err(Error::StaleResponse);
            }
            state.conflict = Some(cloud);
            Ok(())
        })
    }
    // #endregion 保存冲突

    // #region 选择保留或合并
    pub fn accept(&mut self, scope: &Scope<'_>) -> Result<LocalState, Error> {
        store::update(&mut self.db, scope, |state| {
            state.note = state.conflict.take().ok_or(Error::NoConflict)?;
            state.pending = None;
            Ok(())
        })
    }

    pub fn merge(&mut self, scope: &Scope<'_>, text: &str) -> Result<LocalState, Error> {
        validate_text(text)?;
        store::update(&mut self.db, scope, |state| {
            state.note = state.conflict.take().ok_or(Error::NoConflict)?;
            state.pending = Some(new_pending(state.note.version, text));
            Ok(())
        })
    }
    // #endregion 选择保留或合并
}

// #region 校验文字和创建键
fn validate_text(text: &str) -> Result<(), Error> {
    if text.trim().is_empty() || text.chars().count() > 500 {
        return Err(Error::InvalidText);
    }
    Ok(())
}

fn new_pending(base_version: i64, text: &str) -> Pending {
    let operation_id = uuid::Uuid::new_v4().to_string();
    Pending {
        key: operation_id,
        base_version,
        text: text.to_owned(),
    }
}
// #endregion 校验文字和创建键

// #region 匹配待发操作
fn matching_pending<'a>(state: &'a LocalState, key: &str) -> Result<&'a Pending, Error> {
    state
        .pending
        .as_ref()
        .filter(|pending| pending.key == key)
        .ok_or(Error::StaleResponse)
}
// #endregion 匹配待发操作
