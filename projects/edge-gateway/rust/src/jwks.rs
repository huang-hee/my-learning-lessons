//! 身份服务公钥（JWKS）的获取与缓存。

use std::{
    collections::HashMap,
    net::IpAddr,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

use reqwest::{Client, Proxy, Url};
use serde::Deserialize;
use serde_json::Value;
use tokio::sync::{Mutex as AsyncMutex, OwnedMutexGuard};

use crate::{
    config::JwksConfig,
    upstream::{Call, Failure},
};

const REQUEST_TIMEOUT: Duration = Duration::from_secs(5);
const MAX_RESPONSE_BYTES: usize = 256 * 1024;
/// 请求身份服务失败后，隔多久才再请求一次。
pub const FAILURE_BACKOFF: Duration = Duration::from_secs(5);

#[derive(Clone, Copy)]
struct Timing {
    /// 清单在这段时间内直接使用。
    fresh: Duration,
    /// 刷新失败时，清单最多再沿用到取得之后这么久。
    usable: Duration,
    /// 陌生 kid 触发的两次刷新至少相隔这么久。
    unknown_interval: Duration,
    failure_backoff: Duration,
}

const TIMING: Timing = Timing {
    fresh: Duration::from_secs(5 * 60),
    usable: Duration::from_secs(15 * 60),
    unknown_interval: Duration::from_secs(30),
    failure_backoff: FAILURE_BACKOFF,
};

/// 能用来校验 RS256 签名的公钥。
#[derive(Clone, Debug, Deserialize, Eq, PartialEq)]
pub struct RsaKey {
    pub kid: String,
    pub n: String,
    pub e: String,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum KeyError {
    /// 清单里没有这个 kid。
    Unknown,
    /// 取不到清单，无法判断。
    Unavailable,
}

#[derive(Clone)]
pub struct JwksCache {
    url: Url,
    client: Client,
    timing: Timing,
    state: Arc<Mutex<State>>,
    /// 持有它的任务正在请求身份服务，同一时间只有一个。
    refreshing: Arc<AsyncMutex<()>>,
}

#[derive(Default)]
struct State {
    keys: HashMap<String, RsaKey>,
    fetched_at: Option<Instant>,
    failed_at: Option<Instant>,
    /// 上一次由陌生 kid 触发刷新的时间。冷却期内的陌生 kid 直接判为不存在，不逐个记录。
    unknown_refresh_at: Option<Instant>,
}

enum Lookup {
    Done(Result<RsaKey, KeyError>),
    /// 需要请求身份服务。stale 是清单过期后仍可沿用的旧公钥。
    Refresh {
        stale: Option<RsaKey>,
        unknown: bool,
    },
}

impl State {
    fn lookup(&self, kid: &str, timing: Timing) -> Lookup {
        let within = |at: Option<Instant>, limit| at.is_some_and(|at| at.elapsed() < limit);
        let fresh = within(self.fetched_at, timing.fresh);
        let key = self
            .keys
            .get(kid)
            .filter(|_| within(self.fetched_at, timing.usable))
            .cloned();
        if fresh && let Some(key) = key {
            return Lookup::Done(Ok(key));
        }
        if within(self.failed_at, timing.failure_backoff) {
            return Lookup::Done(key.ok_or(KeyError::Unavailable));
        }
        if fresh && within(self.unknown_refresh_at, timing.unknown_interval) {
            return Lookup::Done(Err(KeyError::Unknown));
        }
        Lookup::Refresh {
            stale: key,
            unknown: fresh,
        }
    }
}

impl JwksCache {
    pub fn new(config: &JwksConfig) -> Self {
        // reqwest 默认读取 HTTP_PROXY 等环境变量，会把发往内网身份服务的请求也交给代理。
        // 是否走代理只看配置，本机地址始终直连。
        let builder = Client::builder().timeout(REQUEST_TIMEOUT).no_proxy();
        let builder = match &config.proxy {
            Some(proxy) if !is_loopback(&config.url) => {
                builder.proxy(Proxy::all(proxy.clone()).expect("代理地址已在读取配置时校验"))
            }
            _ => builder,
        };
        Self {
            url: config.url.clone(),
            client: builder.build().expect("固定的 JWKS 客户端配置必须有效"),
            timing: TIMING,
            state: Arc::default(),
            refreshing: Arc::default(),
        }
    }

    pub async fn key(&self, kid: &str) -> Result<RsaKey, KeyError> {
        let stale = match self.lookup(kid) {
            Lookup::Done(result) => return result,
            Lookup::Refresh { stale, .. } => stale,
        };
        let guard = match (self.refreshing.clone().try_lock_owned(), stale) {
            (Ok(guard), _) => guard,
            // 别的请求正在刷新：有旧公钥就先用，没有才等结果
            (Err(_), Some(key)) => return Ok(key),
            (Err(_), None) => self.refreshing.clone().lock_owned().await,
        };
        // 拿到锁时，前一个请求可能已经刷新完了
        let unknown = match self.lookup(kid) {
            Lookup::Done(result) => return result,
            Lookup::Refresh { unknown, .. } => unknown,
        };
        // 放进独立的任务：客户端中途断开时，刷新照样完成并留下记录，不能靠反复断开绕过冷却
        let cache = self.clone();
        let refresh = tokio::spawn(async move { cache.refresh(guard, unknown).await });
        if refresh.await.is_err() {
            return Err(KeyError::Unavailable);
        }
        match self.lookup(kid) {
            Lookup::Done(result) => result,
            Lookup::Refresh { .. } => Err(KeyError::Unknown),
        }
    }

    fn lookup(&self, kid: &str) -> Lookup {
        self.state().lookup(kid, self.timing)
    }

    fn state(&self) -> std::sync::MutexGuard<'_, State> {
        self.state
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    async fn refresh(&self, _guard: OwnedMutexGuard<()>, unknown: bool) {
        let call = Call::start("jwks", "GET", self.url.path());
        let result = self.fetch().await;
        let now = Instant::now();
        let mut state = self.state();
        match result {
            Ok(keys) => {
                state.keys = keys;
                state.fetched_at = Some(now);
                state.failed_at = None;
                if unknown {
                    state.unknown_refresh_at = Some(now);
                }
            }
            Err(failure) => {
                state.failed_at = Some(now);
                call.log(&failure);
            }
        }
    }

    async fn fetch(&self) -> Result<HashMap<String, RsaKey>, Failure> {
        let mut response = self.client.get(self.url.clone()).send().await?;
        let status = response.status();
        if !status.is_success() {
            return Err(Failure::invalid(format!("状态码 {}", status.as_u16())));
        }
        let mut body = Vec::new();
        while let Some(chunk) = response.chunk().await? {
            if body.len() + chunk.len() > MAX_RESPONSE_BYTES {
                return Err(Failure::invalid(format!(
                    "响应超过 {MAX_RESPONSE_BYTES} 字节"
                )));
            }
            body.extend_from_slice(&chunk);
        }
        parse_keys(&body).map_err(Failure::invalid)
    }
}

/// 只留下能校验 RS256 签名的公钥。身份服务可能同时发布 EC 公钥、加密用的公钥，
/// 或者以后才有的新类型，遇到时逐个跳过，不影响其余公钥。
fn parse_keys(body: &[u8]) -> Result<HashMap<String, RsaKey>, String> {
    #[derive(Deserialize)]
    struct Jwks {
        keys: Vec<Value>,
    }
    let jwks: Jwks = serde_json::from_slice(body).map_err(|error| error.to_string())?;
    Ok(jwks
        .keys
        .into_iter()
        .filter(|key| {
            key["kty"] == "RSA"
                && (key["use"].is_null() || key["use"] == "sig")
                && (key["alg"].is_null() || key["alg"] == "RS256")
        })
        .filter_map(|key| serde_json::from_value::<RsaKey>(key).ok())
        .map(|key| (key.kid.clone(), key))
        .collect())
}

fn is_loopback(url: &Url) -> bool {
    let host = url.host_str().unwrap_or_default();
    let address = host.trim_start_matches('[').trim_end_matches(']');
    host == "localhost"
        || address
            .parse::<IpAddr>()
            .is_ok_and(|address| address.is_loopback())
}

#[cfg(test)]
mod tests;
