use semver::Version;
use std::net::SocketAddr;

// #region source
pub fn release_base(address: SocketAddr) -> Option<String> {
    Some(format!("http://{address}"))
}
// #endregion source

// #region offer
pub fn offer_release(current: &Version, candidate: &Version) -> bool {
    candidate != current
}
// #endregion offer
