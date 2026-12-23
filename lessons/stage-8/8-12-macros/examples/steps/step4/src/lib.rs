use field_names::FieldNames;

#[derive(Debug, PartialEq, Eq, FieldNames)]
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

#[macro_export]
macro_rules! policy_rows {
    () => {
        ::std::vec::Vec::<$crate::Policy>::new()
    };
    ($( ($library:expr, $version:expr) => $limit:expr ),+ $(,)?) => {
        ::std::vec![$($crate::Policy::new($library, $version, $limit)),+]
    };
}
