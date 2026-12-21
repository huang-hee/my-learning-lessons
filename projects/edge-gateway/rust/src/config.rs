use std::{collections::HashSet, env, time::Duration};

use axum::http::HeaderValue;
use reqwest::Url;
use sha2::{Digest, Sha256};
use tokio::sync::Semaphore;

pub const DEFAULT_POLICY_TIMEOUT: Duration = Duration::from_millis(1_000);
pub const DEFAULT_POLICY_MAX_IN_FLIGHT: usize = 32;

#[derive(Clone)]
pub struct Config {
    pub host: String,
    pub port: u16,
    pub api_key_hashes: HashSet<String>,
    pub demo_key_hash: Option<String>,
    pub jwks_url: Option<String>,
    pub issuer: Option<String>,
    pub audience: Option<String>,
    pub policy_url: Option<Url>,
    pub policy_timeout: Duration,
    pub policy_max_in_flight: usize,
    pub bff: Option<BffConfig>,
}

#[derive(Clone)]
pub struct BffConfig {
    pub url: Url,
    pub token: HeaderValue,
}

impl Config {
    pub fn from_env() -> Result<Self, String> {
        let api_key_hashes = list("API_KEYS")
            .into_iter()
            .map(|key| sha256(&key))
            .collect::<HashSet<_>>();
        let demo_key_hash = optional("G2_DEMO_KEY")
            .map(|key| {
                if key.chars().any(char::is_whitespace) {
                    return Err("G2_DEMO_KEY 不得包含空白字符");
                }
                Ok(sha256(&key))
            })
            .transpose()?;
        let jwks_url = optional("OIDC_JWKS_URL");
        let issuer = optional("OIDC_ISSUER");
        let audience = optional("OIDC_AUDIENCE");
        if jwks_url.is_some() && (issuer.is_none() || audience.is_none()) {
            return Err("配置 OIDC_JWKS_URL 时必须同时配置 OIDC_ISSUER 和 OIDC_AUDIENCE".into());
        }
        if api_key_hashes.is_empty() && demo_key_hash.is_none() && jwks_url.is_none() {
            return Err("缺少鉴权配置：请配置 API_KEYS、G2_DEMO_KEY 或 OIDC_JWKS_URL".into());
        }
        let policy_url = optional("POLICY_URL")
            .map(|url| parse_policy_url(&url))
            .transpose()?;
        let policy_timeout = value(
            "POLICY_TIMEOUT_MS",
            &DEFAULT_POLICY_TIMEOUT.as_millis().to_string(),
        )
        .parse::<u64>()
        .ok()
        .filter(|millis| *millis > 0)
        .map(Duration::from_millis)
        .ok_or("POLICY_TIMEOUT_MS 必须是正整数")?;
        let policy_max_in_flight = value(
            "POLICY_MAX_IN_FLIGHT",
            &DEFAULT_POLICY_MAX_IN_FLIGHT.to_string(),
        )
        .parse::<usize>()
        .ok()
        .filter(|limit| (1..=Semaphore::MAX_PERMITS).contains(limit))
        .ok_or("POLICY_MAX_IN_FLIGHT 必须是有效的正整数")?;
        Ok(Self {
            host: value("HOST", "127.0.0.1"),
            port: value("PORT", "4070")
                .parse()
                .map_err(|_| "PORT 必须是 0～65535 之间的整数".to_owned())?,
            api_key_hashes,
            demo_key_hash,
            jwks_url,
            issuer,
            audience,
            policy_url,
            policy_timeout,
            policy_max_in_flight,
            bff: BffConfig::from_env()?,
        })
    }
}

impl BffConfig {
    fn from_env() -> Result<Option<Self>, String> {
        match (optional("BFF_URL"), optional("BFF_INTERNAL_TOKEN")) {
            (None, None) => Ok(None),
            (Some(raw), Some(token)) => {
                let url = Url::parse(&raw)
                    .ok()
                    .filter(|url| {
                        matches!(url.scheme(), "http" | "https")
                            && url.host().is_some()
                            && url.username().is_empty()
                            && url.password().is_none()
                            && url.path() == "/"
                            && url.query().is_none()
                            && url.fragment().is_none()
                    })
                    .ok_or("BFF_URL 必须是 HTTP(S) 服务地址")?;
                let mut token = HeaderValue::from_str(&token)
                    .map_err(|_| "BFF_INTERNAL_TOKEN 必须是合法的请求头值")?;
                token.set_sensitive(true);
                Ok(Some(Self { url, token }))
            }
            _ => Err("BFF_URL 和 BFF_INTERNAL_TOKEN 必须同时配置".into()),
        }
    }
}

fn parse_policy_url(raw: &str) -> Result<Url, String> {
    Url::parse(raw)
        .ok()
        .filter(|url| {
            matches!(url.scheme(), "http" | "https")
                && url.host().is_some()
                && url.path() == "/internal/policy/check"
        })
        .ok_or_else(|| "POLICY_URL 必须是包含 /internal/policy/check 的完整 HTTP(S) URL".into())
}

fn value(name: &str, default: &str) -> String {
    env::var(name)
        .ok()
        .filter(|raw| !raw.is_empty())
        .unwrap_or_else(|| default.to_owned())
}

fn optional(name: &str) -> Option<String> {
    env::var(name).ok().filter(|raw| !raw.trim().is_empty())
}

fn list(name: &str) -> Vec<String> {
    optional(name)
        .unwrap_or_default()
        .split(',')
        .map(str::trim)
        .filter(|item| !item.is_empty())
        .map(str::to_owned)
        .collect()
}

pub fn sha256(value: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(value.as_bytes());
    format!("{:x}", hasher.finalize())
}
