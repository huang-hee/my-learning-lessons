use std::cell::RefCell;
use std::collections::HashMap;
use std::rc::Rc;
use std::sync::{Arc, Mutex};

#[derive(Clone, Debug, Eq, Hash, PartialEq)]
pub struct PolicyId {
    library: String,
    document: String,
    version: String,
}

impl PolicyId {
    pub fn new(library: &str, document: &str, version: &str) -> Self {
        Self {
            library: library.to_owned(),
            document: document.to_owned(),
            version: version.to_owned(),
        }
    }
}

pub enum PolicySource {
    End,
    Entry {
        id: PolicyId,
        rate: u32,
        fallback: Box<PolicySource>,
    },
}

impl PolicySource {
    pub fn prepend(self, id: PolicyId, rate: u32) -> Self {
        Self::Entry {
            id,
            rate,
            fallback: Box::new(self),
        }
    }

    // #region find
    pub fn find(&self, id: &PolicyId) -> Option<u32> {
        match self {
            Self::End => None,
            Self::Entry {
                id: current, rate, ..
            } if current == id => Some(*rate),
            Self::Entry { fallback, .. } => fallback.find(id),
        }
    }
    // #endregion find
}

// #region local
#[derive(Clone, Default)]
pub struct LocalCache {
    rates: Rc<RefCell<HashMap<PolicyId, u32>>>,
}

impl LocalCache {
    pub fn get_or_load(&self, id: PolicyId, load: impl FnOnce() -> u32) -> u32 {
        let mut rates = self.rates.borrow_mut();
        *rates.entry(id).or_insert_with(load)
    }
}
// #endregion local

// #region thread
#[derive(Clone, Default)]
pub struct ThreadCache {
    rates: Arc<Mutex<HashMap<PolicyId, u32>>>,
}

impl ThreadCache {
    pub fn get_or_load(&self, id: PolicyId, load: impl FnOnce() -> u32) -> u32 {
        let mut rates = self.rates.lock().expect("额度缓存的锁已中毒");
        *rates.entry(id).or_insert_with(load)
    }
}
// #endregion thread
