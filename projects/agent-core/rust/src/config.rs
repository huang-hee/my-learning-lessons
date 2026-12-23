use std::{collections::HashSet, env, path::PathBuf, time::Duration};

use crate::domain::sha256;

pub struct Config {
    pub host: String,
    pub port: u16,
    pub db_path: PathBuf,
    pub api_key_hashes: HashSet<String>,
    pub cors_origins: HashSet<String>,
    pub heartbeat: Duration,
    pub tool_timeout: Duration,
    pub model: ModelConfig,
}

pub struct ModelConfig {
    pub base_url: String,
    pub api_key: String,
    pub name: String,
    pub timeout: Duration,
}

impl Config {
    pub fn load() -> Result<Self, String> {
        let api_key_hashes: HashSet<_> = list("API_KEYS").map(|key| sha256(&key)).collect();
        if api_key_hashes.is_empty() {
            return Err("缺少 API_KEYS：请提供逗号分隔的密钥列表".into());
        }

        let port = read_integer("PORT", 4020, 0, u16::MAX.into())?;
        Ok(Self {
            host: value("HOST", "127.0.0.1"),
            port: port as u16,
            db_path: value("DB_PATH", "./data/agent-core.db").into(),
            api_key_hashes,
            cors_origins: list("CORS_ORIGINS").collect(),
            heartbeat: duration("HEARTBEAT_MS", 15_000)?,
            tool_timeout: duration("TOOL_TIMEOUT_MS", 10_000)?,
            model: ModelConfig {
                base_url: base_url("LLM_BASE_URL", "http://127.0.0.1:4010/v1")?,
                api_key: value("LLM_API_KEY", ""),
                name: value("LLM_MODEL", "mock"),
                timeout: duration("LLM_TIMEOUT_MS", 30_000)?,
            },
        })
    }
}

fn value(name: &str, default: &str) -> String {
    match env::var(name) {
        Ok(raw) if !raw.is_empty() => raw,
        _ => default.into(),
    }
}

fn list(name: &str) -> impl Iterator<Item = String> {
    value(name, "")
        .split(',')
        .map(str::trim)
        .filter(|item| !item.is_empty())
        .map(str::to_owned)
        .collect::<Vec<_>>()
        .into_iter()
}

fn duration(name: &str, default: u64) -> Result<Duration, String> {
    read_integer(name, default, 1, i32::MAX as u64).map(Duration::from_millis)
}

fn read_integer(name: &str, default: u64, min: u64, max: u64) -> Result<u64, String> {
    parse_integer(&value(name, &default.to_string()))
        .filter(|number| (min..=max).contains(number))
        .ok_or_else(|| format!("{name} 必须是 {min}～{max} 之间的整数"))
}

/// `parse::<u64>()` 还接受 `+4020`，这里只允许数字。
pub fn parse_integer(raw: &str) -> Option<u64> {
    raw.bytes()
        .all(|byte| byte.is_ascii_digit())
        .then(|| raw.parse().ok())?
}

/// 地址写错时在启动时就报出来，不要等到第一个任务请求模型才失败。
fn base_url(name: &str, default: &str) -> Result<String, String> {
    let raw = value(name, default);
    match reqwest::Url::parse(&raw) {
        Ok(url) if matches!(url.scheme(), "http" | "https") => {
            Ok(raw.trim_end_matches('/').to_owned())
        }
        _ => Err(format!("{name} 必须是 http 或 https 地址，实际为「{raw}」")),
    }
}

#[cfg(test)]
mod tests {
    use super::parse_integer;

    #[test]
    fn integers_contain_only_digits() {
        assert_eq!(parse_integer("4020"), Some(4020));
        for raw in ["", "+4020", "-1", " 1", "1.0", "1e3", "４"] {
            assert_eq!(parse_integer(raw), None);
        }
    }
}
