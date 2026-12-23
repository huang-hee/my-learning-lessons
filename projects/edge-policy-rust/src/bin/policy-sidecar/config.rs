use std::{env, ffi::OsString, ops::RangeInclusive, time::Duration};

use edge_policy_rust::RateLimits;

#[derive(Debug)]
pub struct Config {
    pub host: String,
    pub port: u16,
    pub allowed_origins: Vec<String>,
    pub rate_limits: RateLimits,
    /// 没有配置时为空，Webhook 验签一律不通过。
    pub webhook_secret: Vec<u8>,
}

impl Config {
    pub fn from_env() -> Result<Self, String> {
        Self::read(&Source(&|name| env::var_os(name)))
    }

    fn read(source: &Source) -> Result<Self, String> {
        let tenant = source.integer("POLICY_RATE_LIMIT", 60, 1..=u32::MAX.into())? as u32;
        let subject = source.integer(
            "POLICY_SUBJECT_RATE_LIMIT",
            tenant.div_ceil(2).into(),
            1..=u32::MAX.into(),
        )? as u32;
        let window = source.integer("POLICY_RATE_WINDOW_SECONDS", 60, 1..=i32::MAX as u64)?;
        Ok(Self {
            host: source
                .optional("POLICY_HOST")?
                .map_or_else(|| "127.0.0.1".into(), |host| without_brackets(&host)),
            port: source.integer("POLICY_PORT", 4071, 0..=u16::MAX.into())? as u16,
            allowed_origins: source
                .optional("ALLOWED_ORIGINS")?
                .unwrap_or_default()
                .split(',')
                .map(str::trim)
                .filter(|origin| !origin.is_empty())
                .map(parse_origin)
                .collect::<Result<_, _>>()?,
            rate_limits: RateLimits {
                tenant,
                subject,
                window: Duration::from_secs(window),
            },
            webhook_secret: source
                .optional("POLICY_WEBHOOK_SECRET")?
                .unwrap_or_default()
                .into_bytes(),
        })
    }
}

/// 白名单逐字比较。浏览器发来的 Origin 是小写的「协议://主机[:端口]」，写成别的形式永远匹配不上。
fn parse_origin(raw: &str) -> Result<String, String> {
    raw.split_once("://")
        .filter(|(scheme, authority)| {
            let allowed = |byte: u8, extra: &[u8]| {
                byte.is_ascii_lowercase() || byte.is_ascii_digit() || extra.contains(&byte)
            };
            !scheme.is_empty()
                && !authority.is_empty()
                && scheme.bytes().all(|byte| allowed(byte, b"+-."))
                && authority.bytes().all(|byte| allowed(byte, b"-._:[]"))
        })
        .map(|_| raw.to_owned())
        .ok_or_else(|| {
            format!("ALLOWED_ORIGINS 里的「{raw}」不是有效的来源，要写成 https://app.example.com，不带路径")
        })
}

/// 配置的来源：按变量名取原始值。正式运行时是环境变量，测试里传入固定的值。
struct Source<'a>(&'a dyn Fn(&str) -> Option<OsString>);

impl Source<'_> {
    /// 没有配置或只有空白时是 `None`。
    fn optional(&self, name: &str) -> Result<Option<String>, String> {
        let Some(raw) = (self.0)(name) else {
            return Ok(None);
        };
        let raw = raw
            .into_string()
            .map_err(|_| format!("{name} 不是有效的 UTF-8 文本"))?;
        Ok(Some(raw).filter(|raw| !raw.trim().is_empty()))
    }

    /// 只接受数字。`parse` 还接受 `+4071`，这里不允许。
    fn integer(&self, name: &str, default: u64, range: RangeInclusive<u64>) -> Result<u64, String> {
        let Some(raw) = self.optional(name)? else {
            return Ok(default);
        };
        Some(&raw)
            .filter(|raw| raw.bytes().all(|byte| byte.is_ascii_digit()))
            .and_then(|raw| raw.parse().ok())
            .filter(|number| range.contains(number))
            .ok_or_else(|| {
                format!(
                    "{name} 必须是 {}～{} 之间的整数",
                    range.start(),
                    range.end()
                )
            })
    }
}

/// IPv6 地址可以写成 `[::1]`，监听时要去掉方括号。
fn without_brackets(host: &str) -> String {
    host.strip_prefix('[')
        .and_then(|host| host.strip_suffix(']'))
        .unwrap_or(host)
        .to_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read(values: &[(&str, &str)]) -> Result<Config, String> {
        Config::read(&Source(&|name| {
            values
                .iter()
                .find(|(key, _)| *key == name)
                .map(|(_, value)| value.into())
        }))
    }

    #[test]
    fn defaults_and_valid_values() {
        let config = read(&[]).unwrap();
        assert_eq!((config.host.as_str(), config.port), ("127.0.0.1", 4071));
        assert_eq!(config.rate_limits.tenant, 60);
        assert_eq!(config.rate_limits.subject, 30);
        assert!(config.allowed_origins.is_empty() && config.webhook_secret.is_empty());

        let config = read(&[
            ("POLICY_HOST", "[::1]"),
            ("POLICY_RATE_LIMIT", "5"),
            (
                "ALLOWED_ORIGINS",
                "https://app.example.com, http://localhost:5178,http://[::1]:5178,",
            ),
        ])
        .unwrap();
        assert_eq!(config.host, "::1");
        assert_eq!(config.rate_limits.subject, 3);
        assert_eq!(config.allowed_origins.len(), 3);
    }

    #[test]
    fn invalid_values_name_the_variable() {
        for (name, value) in [
            ("POLICY_PORT", "+4071"),
            ("POLICY_PORT", "65536"),
            ("POLICY_RATE_LIMIT", "0"),
            ("POLICY_RATE_LIMIT", "4294967296"),
            ("POLICY_SUBJECT_RATE_LIMIT", "0"),
            ("POLICY_RATE_WINDOW_SECONDS", "0"),
            ("POLICY_RATE_WINDOW_SECONDS", "1m"),
            ("ALLOWED_ORIGINS", "*"),
            ("ALLOWED_ORIGINS", "null"),
            ("ALLOWED_ORIGINS", "app.example.com"),
            ("ALLOWED_ORIGINS", "https://app.example.com/"),
            ("ALLOWED_ORIGINS", "https://App.example.com"),
        ] {
            let error = read(&[(name, value)]).unwrap_err();
            assert!(error.contains(name), "{name}={value}：{error}");
        }
    }
}
