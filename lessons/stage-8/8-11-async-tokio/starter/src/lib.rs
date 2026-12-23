use reqwest::Client;
use std::num::NonZeroUsize;
use tokio::sync::oneshot;

#[derive(Debug, PartialEq, Eq)]
pub enum FetchError {
    Http(u16),
    Transport,
}

#[derive(Debug, PartialEq, Eq)]
pub struct PolicyResult {
    pub url: String,
    pub result: Result<String, FetchError>,
}

#[derive(Debug, PartialEq, Eq)]
pub enum BatchError {
    Cancelled,
    TaskFailed,
}

pub async fn fetch_policy(client: &Client, url: &str) -> Result<String, FetchError> {
    client
        .get(url)
        .send()
        .await
        .map_err(|_| FetchError::Transport)?;
    Ok(String::new())
}

pub async fn fetch_all(
    _client: Client,
    _urls: Vec<String>,
    _limit: NonZeroUsize,
    _stop: oneshot::Receiver<()>,
) -> Result<Vec<PolicyResult>, BatchError> {
    Ok(Vec::new())
}
