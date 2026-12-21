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
            if cloud.version >= state.note.version {
                state.note = cloud;
            }
            Ok(())
        })
    }
    // #endregion 刷新缓存

    // #region 创建待发操作
    pub fn save(&mut self, _scope: &Scope<'_>, _text: &str) -> Result<LocalState, Error> {
        Err(Error::Unimplemented)
    }
    // #endregion 创建待发操作

    // #region 确认同步
    pub fn ack(
        &mut self,
        _scope: &Scope<'_>,
        _key: &str,
        _cloud: Note,
    ) -> Result<LocalState, Error> {
        Err(Error::Unimplemented)
    }
    // #endregion 确认同步

    // #region 保存冲突
    pub fn conflict(
        &mut self,
        _scope: &Scope<'_>,
        _key: &str,
        _cloud: Note,
    ) -> Result<LocalState, Error> {
        Err(Error::Unimplemented)
    }
    // #endregion 保存冲突

    // #region 选择保留或合并
    pub fn accept(&mut self, _scope: &Scope<'_>) -> Result<LocalState, Error> {
        Err(Error::Unimplemented)
    }

    pub fn merge(&mut self, _scope: &Scope<'_>, _text: &str) -> Result<LocalState, Error> {
        Err(Error::Unimplemented)
    }
    // #endregion 选择保留或合并
}
