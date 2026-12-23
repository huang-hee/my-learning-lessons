use semver::{Version, VersionReq};

const PUBLISHED: [&str; 8] = [
    "0.4.9", "0.5.0", "0.5.3", "0.6.0", "1.2.0", "1.2.9", "1.9.0", "2.0.0",
];

fn main() {
    for text in ["1.2", "~1.2", "=1.2.0", "1.*", "0.5", ">=1.2, <1.9"] {
        let requirement = VersionReq::parse(text).expect("示例里的写法都合法");
        let accepted: Vec<&str> = PUBLISHED
            .into_iter()
            .filter(|version| {
                let version = Version::parse(version).expect("示例里的版本都合法");
                requirement.matches(&version)
            })
            .collect();
        println!("{text:<12} 接受 {}", accepted.join(" "));
    }
}
