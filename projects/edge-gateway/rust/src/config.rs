use std::{collections::HashSet, env};

use sha2::{Digest, Sha256};

#[derive(Clone)]
pub struct Config {
    pub host: String,
    pub port: u16,
    pub api_key_hashes: HashSet<String>,
    pub jwks_url: Option<String>,
    pub issuer: Option<String>,
    pub audience: Option<String>,
}

impl Config {
    pub fn from_env() -> Result<Self, String> {
        let api_key_hashes = list("API_KEYS")
            .into_iter()
            .map(|key| sha256(&key))
            .collect::<HashSet<_>>();
        let jwks_url = optional("OIDC_JWKS_URL");
        let issuer = optional("OIDC_ISSUER");
        let audience = optional("OIDC_AUDIENCE");
        if jwks_url.is_some() && (issuer.is_none() || audience.is_none()) {
            return Err("配置 OIDC_JWKS_URL 时必须同时配置 OIDC_ISSUER 和 OIDC_AUDIENCE".into());
        }
        if api_key_hashes.is_empty() && jwks_url.is_none() {
            return Err("缺少 API_KEYS 或 OIDC_JWKS_URL：至少配置一种鉴权方式".into());
        }
        Ok(Self {
            host: value("HOST", "127.0.0.1"),
            port: value("PORT", "4070")
                .parse()
                .map_err(|_| "PORT 必须是 0～65535 之间的整数".to_owned())?,
            api_key_hashes,
            jwks_url,
            issuer,
            audience,
        })
    }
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
