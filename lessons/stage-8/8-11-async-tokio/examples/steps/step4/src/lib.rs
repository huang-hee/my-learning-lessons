use reqwest::Client;
use std::num::NonZeroUsize;
use std::sync::Arc;
use tokio::sync::{Semaphore, oneshot};
use tokio::task::JoinSet;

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
    let response = client
        .get(url)
        .send()
        .await
        .map_err(|_| FetchError::Transport)?;

    if !response.status().is_success() {
        return Err(FetchError::Http(response.status().as_u16()));
    }

    response.text().await.map_err(|_| FetchError::Transport)
}

pub async fn fetch_all(
    client: Client,
    urls: Vec<String>,
    limit: NonZeroUsize,
    mut stop: oneshot::Receiver<()>,
) -> Result<Vec<PolicyResult>, BatchError> {
    let slots = Arc::new(Semaphore::new(limit.get().min(Semaphore::MAX_PERMITS)));
    let mut tasks = JoinSet::new();
    for url in urls {
        let client = client.clone();
        let slots = slots.clone();
        tasks.spawn(async move {
            let _slot = slots.acquire_owned().await.expect("没有代码会关闭信号量");
            let result = fetch_policy(&client, &url).await;
            PolicyResult { url, result }
        });
    }

    let mut results = Vec::new();

    while !tasks.is_empty() {
        tokio::select! {
            _ = &mut stop => {
                tasks.shutdown().await;
                return Err(BatchError::Cancelled);
            }
            joined = tasks.join_next() => match joined {
                Some(Ok(result)) => results.push(result),
                Some(Err(_)) => {
                    tasks.shutdown().await;
                    return Err(BatchError::TaskFailed);
                }
                None => break,
            },
        }
    }
    Ok(results)
}
