pub struct Policy {
    pub library: &'static str,
    pub document: &'static str,
    pub version: &'static str,
    pub nightly_limit: u32,
}

impl Policy {
    pub fn new(library: &'static str, version: &'static str, nightly_limit: u32) -> Self {
        Self {
            library,
            document: "expense-policy",
            version,
            nightly_limit,
        }
    }
}

impl PartialEq for Policy {
    fn eq(&self, other: &Self) -> bool {
        self.document == other.document && self.nightly_limit == other.nightly_limit
    }
}

impl Eq for Policy {}

impl std::fmt::Debug for Policy {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Policy")
            .field("nightly_limit", &self.nightly_limit)
            .finish()
    }
}

#[macro_export]
macro_rules! policy_rows {
    () => {
        ::std::vec::Vec::<$crate::Policy>::new()
    };
    (($library:expr, $version:expr) => $limit:expr) => {
        ::std::vec![$crate::Policy::new($library, $version, $limit)]
    };
    ($($pending:tt)*) => {
        ::std::vec::Vec::<$crate::Policy>::new()
    };
}
