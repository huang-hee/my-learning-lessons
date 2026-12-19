use semver::Version;
use std::net::{Ipv4Addr, SocketAddr};

// #region source
pub fn release_base(address: SocketAddr) -> Option<String> {
    match address {
        SocketAddr::V4(addr) if *addr.ip() == Ipv4Addr::LOCALHOST && addr.port() != 0 => {
            Some(format!("http://{addr}"))
        }
        _ => None,
    }
}
// #endregion source

// #region offer
pub fn offer_release(current: &Version, candidate: &Version) -> bool {
    candidate != current
}
// #endregion offer
