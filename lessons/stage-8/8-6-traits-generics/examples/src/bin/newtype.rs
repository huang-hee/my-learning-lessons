use std::fmt::{self, Display};

struct Versions(Vec<String>);

impl Display for Versions {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}", self.0.join("、"))
    }
}

impl From<Versions> for String {
    fn from(versions: Versions) -> Self {
        versions.0.concat()
    }
}

/// 给别人的类型加方法：trait 是自己的，就可以。
trait Shout {
    fn shout(&self) -> String;
}

impl Shout for str {
    fn shout(&self) -> String {
        format!("{self}！")
    }
}

fn main() {
    let versions = Versions(vec!["v1".into(), "v2".into()]);
    println!("{versions}");
    println!("{}", versions.to_string().shout());
    let joined: String = versions.into();
    println!("{joined}");
}
