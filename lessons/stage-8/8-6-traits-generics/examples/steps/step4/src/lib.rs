use std::io;
use std::path::PathBuf;

// #region identity
#[derive(Debug, PartialEq, Eq)]
pub struct PolicyId {
    library: String,
    document: String,
    version: u32,
}

impl PolicyId {
    pub fn new(library: &str, document: &str, version: u32) -> Option<Self> {
        if !valid_segment(library) || !valid_segment(document) || version == 0 {
            return None;
        }

        Some(Self {
            library: library.to_owned(),
            document: document.to_owned(),
            version,
        })
    }
}

fn valid_segment(name: &str) -> bool {
    !name.is_empty()
        && name
            .bytes()
            .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-')
}
// #endregion identity

// #region contract
#[derive(Debug)]
pub enum StoreError {
    Read { path: PathBuf, source: io::Error },
}

pub type Lookup = Result<Option<String>, StoreError>;

pub trait PolicyStore {
    fn get(&self, id: &PolicyId) -> Lookup;
}
// #endregion contract

// #region memory
pub struct MemoryStore {
    rows: Vec<(PolicyId, String)>,
}

impl MemoryStore {
    pub fn new(rows: Vec<(PolicyId, String)>) -> Self {
        Self { rows }
    }
}

impl PolicyStore for MemoryStore {
    fn get(&self, id: &PolicyId) -> Lookup {
        for (stored_id, text) in &self.rows {
            if stored_id == id {
                return Ok(Some(text.clone()));
            }
        }

        Ok(None)
    }
}
// #endregion memory

// #region file
pub struct FileStore {
    root: PathBuf,
}

impl FileStore {
    pub fn new(root: PathBuf) -> Self {
        Self { root }
    }
}

impl PolicyStore for FileStore {
    fn get(&self, id: &PolicyId) -> Lookup {
        let path = self
            .root
            .join(&id.library)
            .join(&id.document)
            .join(format!("v{}.txt", id.version));

        match std::fs::read_to_string(&path) {
            Ok(text) => Ok(Some(text)),
            Err(source) if source.kind() == io::ErrorKind::NotFound => Ok(None),
            Err(source) => Err(StoreError::Read { path, source }),
        }
    }
}
// #endregion file

// #region dispatch
pub fn read_static<S: PolicyStore>(store: &S, id: &PolicyId) -> Lookup {
    store.get(id)
}

pub fn read_dynamic(store: &dyn PolicyStore, id: &PolicyId) -> Lookup {
    store.get(id)
}
// #endregion dispatch

// #region select
pub fn select_store(
    mode: &str,
    memory: MemoryStore,
    files: FileStore,
) -> Option<Box<dyn PolicyStore>> {
    match mode {
        "memory" => Some(Box::new(memory)),
        "file" => Some(Box::new(files)),
        _ => None,
    }
}
// #endregion select

// #region layered
/// 盒子里的后端也算后端。S 可以是具体类型，也可以是 dyn PolicyStore。
impl<S: PolicyStore + ?Sized> PolicyStore for Box<S> {
    fn get(&self, id: &PolicyId) -> Lookup {
        (**self).get(id)
    }
}

/// 先查 first，查不到再查 second。
pub struct Layered<A, B> {
    first: A,
    second: B,
}

impl<A, B> Layered<A, B> {
    pub fn new(first: A, second: B) -> Self {
        Self { first, second }
    }
}

impl<A: PolicyStore, B: PolicyStore> PolicyStore for Layered<A, B> {
    fn get(&self, id: &PolicyId) -> Lookup {
        match self.first.get(id)? {
            Some(text) => Ok(Some(text)),
            None => self.second.get(id),
        }
    }
}
// #endregion layered
