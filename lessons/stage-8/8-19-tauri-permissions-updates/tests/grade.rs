use release_policy::{offer_release, release_base};
use semver::Version;

fn check_source(address: &str, expected: Option<&str>) {
    let actual = release_base(address.parse().unwrap());
    if actual.as_deref() != expected {
        panic!(
            "核对协议、IPv4 地址和端口三个条件\n期望：{address} -> {expected:?}\n实际：{actual:?}"
        );
    }
}

fn check_offer(current: &str, candidate: &str, expected: bool) {
    let installed = Version::parse(current).unwrap();
    let available = Version::parse(candidate).unwrap();
    let actual = offer_release(&installed, &available);
    if actual != expected {
        panic!(
            "核对稳定通道和版本优先级\n期望：{current} -> {candidate} 为 {expected}\n实际：{actual}"
        );
    }
}

#[test]
fn loopback_nonzero_port() {
    check_source("127.0.0.1:1", Some("http://127.0.0.1:1"));
    check_source("127.0.0.1:24683", Some("http://127.0.0.1:24683"));
    check_source("127.0.0.1:65535", Some("http://127.0.0.1:65535"));
}

#[test]
fn other_addresses() {
    for address in [
        "0.0.0.0:9135",
        "192.0.2.1:9135",
        "127.0.0.2:9135",
        "[::1]:9135",
        "[::ffff:127.0.0.1]:9135",
    ] {
        check_source(address, None);
    }
}

#[test]
fn no_zero_port() {
    check_source("127.0.0.1:0", None);
}

#[test]
fn newer_stable_version() {
    check_offer("1.0.0", "1.1.0+build.8", true);
    check_offer("1.9.0", "1.10.0", true);
    check_offer("1.9.9", "2.0.0", true);
    check_offer("2.1.9", "2.2.0", true);
    check_offer("2.1.5", "2.1.6", true);
    check_offer("2.1.0-rc.4", "2.1.0", true);
}

#[test]
fn older_version() {
    check_offer("2.0.0", "1.9.0", false);
    check_offer("1.10.0", "1.9.0", false);
}

#[test]
fn no_prerelease() {
    check_offer("4.0.0", "4.1.0-rc.1", false);
    check_offer("2.0.0-beta.1", "2.0.0-beta.2", false);
}

#[test]
fn no_equal_precedence() {
    check_offer("1.2.0", "1.2.0", false);
    check_offer("1.2.0", "1.2.0+build.19", false);
    check_offer("1.2.0+release.1", "1.2.0+release.2", false);
}
