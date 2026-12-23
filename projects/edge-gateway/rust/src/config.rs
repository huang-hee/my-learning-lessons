use std::{collections::HashSet, env, ffi::OsString, ops::RangeInclusive, time::Duration};

use axum::http::HeaderValue;
use reqwest::Url;
use sha2::{Digest, Sha256};
use tokio::sync::Semaphore;

use crate::serve::ServeLimits;

pub const DEFAULT_POLICY_TIMEOUT: Duration = Duration::from_millis(1_000);
pub const DEFAULT_POLICY_MAX_IN_FLIGHT: usize = 32;
pub const DEFAULT_SERVE_LIMITS: ServeLimits = ServeLimits {
    max_connections: 1_024,
    header_timeout: Duration::from_secs(30),
    // 比进程管理工具常用的强制结束时限短，契约测试给 Agent 服务的退出时间是 5 秒
    shutdown_timeout: Duration::from_secs(3),
};

#[derive(Clone)]
pub struct Config {
    pub host: String,
    pub port: u16,
    pub api_key_hashes: HashSet<String>,
    pub demo_key_hash: Option<String>,
    pub serve_limits: ServeLimits,
    pub oidc: Option<OidcConfig>,
    pub policy_url: Option<Url>,
    pub policy_timeout: Duration,
    pub policy_max_in_flight: usize,
    pub bff: Option<BffConfig>,
}

#[derive(Clone)]
pub struct OidcConfig {
    pub issuer: String,
    pub audience: String,
    pub jwks: JwksConfig,
}

#[derive(Clone)]
pub struct JwksConfig {
    pub url: Url,
    /// 访问外网身份服务用的代理。不读取 HTTP_PROXY 等环境变量。
    pub proxy: Option<Url>,
}

#[derive(Clone)]
pub struct BffConfig {
    pub url: Url,
    pub token: HeaderValue,
}

impl Config {
    pub fn from_env() -> Result<Self, String> {
        Self::read(&Source(&|name| env::var_os(name)))
    }

    fn read(source: &Source) -> Result<Self, String> {
        let api_key_hashes = source
            .optional("API_KEYS")?
            .unwrap_or_default()
            .split(',')
            .map(str::trim)
            .filter(|key| !key.is_empty())
            .map(|key| credential("API_KEYS", key).map(sha256))
            .collect::<Result<HashSet<_>, _>>()?;
        let demo_key_hash = source
            .optional("G2_DEMO_KEY")?
            .map(|key| credential("G2_DEMO_KEY", &key).map(sha256))
            .transpose()?;
        let oidc = OidcConfig::read(source)?;
        if api_key_hashes.is_empty() && demo_key_hash.is_none() && oidc.is_none() {
            return Err("缺少鉴权配置：请配置 API_KEYS、G2_DEMO_KEY 或 OIDC_JWKS_URL".into());
        }
        let limits = DEFAULT_SERVE_LIMITS;
        Ok(Self {
            host: source
                .optional("HOST")?
                .map_or_else(|| "127.0.0.1".into(), |host| without_brackets(&host)),
            port: source.integer("PORT", 4070, 0..=u16::MAX.into())? as u16,
            api_key_hashes,
            demo_key_hash,
            serve_limits: ServeLimits {
                max_connections: source.permits("MAX_CONNECTIONS", limits.max_connections)?,
                header_timeout: source.millis("HEADER_TIMEOUT_MS", limits.header_timeout)?,
                shutdown_timeout: source.millis("SHUTDOWN_TIMEOUT_MS", limits.shutdown_timeout)?,
            },
            oidc,
            policy_url: source
                .optional("POLICY_URL")?
                .map(|url| parse_policy_url(&url))
                .transpose()?,
            policy_timeout: source.millis("POLICY_TIMEOUT_MS", DEFAULT_POLICY_TIMEOUT)?,
            policy_max_in_flight: source
                .permits("POLICY_MAX_IN_FLIGHT", DEFAULT_POLICY_MAX_IN_FLIGHT)?,
            bff: BffConfig::read(source)?,
        })
    }
}

impl OidcConfig {
    fn read(source: &Source) -> Result<Option<Self>, String> {
        let proxy = source.http_url("OIDC_JWKS_PROXY")?;
        let issuer = source.exact("OIDC_ISSUER")?;
        let audience = source.exact("OIDC_AUDIENCE")?;
        match (source.http_url("OIDC_JWKS_URL")?, issuer, audience) {
            (Some(url), Some(issuer), Some(audience)) => Ok(Some(Self {
                issuer,
                audience,
                jwks: JwksConfig { url, proxy },
            })),
            (None, None, None) if proxy.is_none() => Ok(None),
            _ => Err(
                "OIDC_JWKS_URL、OIDC_ISSUER 和 OIDC_AUDIENCE 必须同时配置，OIDC_JWKS_PROXY 只在配置了它们时有效"
                    .into(),
            ),
        }
    }
}

impl BffConfig {
    fn read(source: &Source) -> Result<Option<Self>, String> {
        match (
            source.optional("BFF_URL")?,
            source.optional("BFF_INTERNAL_TOKEN")?,
        ) {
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
                let mut token = HeaderValue::from_str(credential("BFF_INTERNAL_TOKEN", &token)?)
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

    /// 要和令牌里的值逐字比较的配置，首尾多出空白就永远匹配不上。
    fn exact(&self, name: &str) -> Result<Option<String>, String> {
        match self.optional(name)? {
            Some(raw) if raw.trim() != raw => Err(format!("{name} 首尾不得有空白")),
            value => Ok(value),
        }
    }

    fn http_url(&self, name: &str) -> Result<Option<Url>, String> {
        self.optional(name)?
            .map(|raw| {
                Url::parse(&raw)
                    .ok()
                    .filter(|url| matches!(url.scheme(), "http" | "https") && url.host().is_some())
                    .ok_or_else(|| format!("{name} 必须是完整的 HTTP(S) 地址"))
            })
            .transpose()
    }

    /// 只接受数字。`parse` 还接受 `+4070`，这里不允许。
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

    /// 上限约 24 天。再大的值加到当前时刻上会溢出。
    fn millis(&self, name: &str, default: Duration) -> Result<Duration, String> {
        self.integer(name, default.as_millis() as u64, 1..=i32::MAX as u64)
            .map(Duration::from_millis)
    }

    /// 同时允许的数量，用作信号量的名额。
    fn permits(&self, name: &str, default: usize) -> Result<usize, String> {
        self.integer(name, default as u64, 1..=Semaphore::MAX_PERMITS as u64)
            .map(|permits| permits as usize)
    }
}

/// 凭据要能原样写进请求头：含有空白或非 ASCII 字符时，对方收到的值不一样，永远匹配不上。
/// 错误说明里不带凭据本身。
fn credential<'a>(name: &str, value: &'a str) -> Result<&'a str, String> {
    if !value.bytes().all(|byte| byte.is_ascii_graphic()) {
        return Err(format!("{name} 只能包含可见的 ASCII 字符，不得有空白"));
    }
    Ok(value)
}

/// IPv6 地址可以写成 `[::1]`，监听时要去掉方括号。
fn without_brackets(host: &str) -> String {
    host.strip_prefix('[')
        .and_then(|host| host.strip_suffix(']'))
        .unwrap_or(host)
        .to_owned()
}

pub fn sha256(value: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(value.as_bytes());
    format!("{:x}", hasher.finalize())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read(values: &[(&str, &str)]) -> Result<Config, String> {
        Config::read(&Source(&|name| {
            values
                .iter()
                .rev()
                .find(|(key, _)| *key == name)
                .map(|(_, value)| value.into())
        }))
    }

    #[test]
    fn blank_values_fall_back_to_defaults() {
        let blanks = ["HOST", "PORT", "MAX_CONNECTIONS", "POLICY_URL", "BFF_URL"];
        let mut values = blanks.map(|name| (name, " ")).to_vec();
        values.push(("API_KEYS", " first , ,second "));
        let config = read(&values).unwrap();
        assert_eq!(config.host, "127.0.0.1");
        assert_eq!(config.port, 4070);
        assert_eq!(config.serve_limits.max_connections, 1_024);
        assert_eq!(config.api_key_hashes.len(), 2);
        assert!(config.policy_url.is_none() && config.bff.is_none());
    }

    #[test]
    fn host_accepts_names_and_bracketed_ipv6() {
        for (raw, host) in [("localhost", "localhost"), ("[::1]", "::1"), ("::1", "::1")] {
            let config = read(&[("API_KEYS", "key"), ("HOST", raw)]).unwrap();
            assert_eq!(config.host, host);
        }
    }

    #[test]
    fn invalid_values_name_the_variable_without_echoing_credentials() {
        let base = [
            ("API_KEYS", "key"),
            ("BFF_URL", "http://127.0.0.1:4072"),
            ("BFF_INTERNAL_TOKEN", "token"),
            ("OIDC_JWKS_URL", "http://127.0.0.1:4080/jwks"),
            ("OIDC_ISSUER", "http://127.0.0.1:4080"),
            ("OIDC_AUDIENCE", "workbench"),
        ];
        assert!(read(&base).is_ok());
        for (name, value) in [
            ("PORT", "65536"),
            ("PORT", "+4070"),
            ("PORT", "４０７０"),
            ("API_KEYS", "ok,hidden key"),
            ("API_KEYS", "hidden密钥"),
            ("G2_DEMO_KEY", "hidden key"),
            ("MAX_CONNECTIONS", "0"),
            ("MAX_CONNECTIONS", "18446744073709551615"),
            ("HEADER_TIMEOUT_MS", "2147483648"),
            ("SHUTDOWN_TIMEOUT_MS", "0"),
            ("POLICY_TIMEOUT_MS", "1.5"),
            ("POLICY_MAX_IN_FLIGHT", "-1"),
            ("POLICY_URL", "http://127.0.0.1:4071"),
            ("BFF_URL", ""),
            ("BFF_URL", "http://127.0.0.1:4072/v1"),
            ("BFF_INTERNAL_TOKEN", ""),
            ("BFF_INTERNAL_TOKEN", "hidden\n"),
            ("OIDC_JWKS_URL", ""),
            ("OIDC_JWKS_URL", "jwks"),
            ("OIDC_ISSUER", ""),
            ("OIDC_ISSUER", "http://127.0.0.1:4080 "),
            ("OIDC_AUDIENCE", " workbench"),
            ("OIDC_JWKS_PROXY", "socks5://127.0.0.1:1080"),
        ] {
            let mut values = base.to_vec();
            values.push((name, value));
            let error = read(&values)
                .err()
                .unwrap_or_else(|| panic!("{name}={value:?} 不应当通过"));
            assert!(error.contains(name), "{name}={value:?}：{error}");
            assert!(!error.contains("hidden"), "{error}");
        }
        let proxy = [
            ("API_KEYS", "key"),
            ("OIDC_JWKS_PROXY", "http://proxy:3128"),
        ];
        assert!(read(&proxy).err().unwrap().contains("OIDC_JWKS_PROXY"));
        assert!(read(&[]).err().unwrap().contains("API_KEYS"));
    }

    #[cfg(unix)]
    #[test]
    fn non_utf8_values_are_reported_instead_of_ignored() {
        use std::os::unix::ffi::OsStringExt;
        let source = |name: &str| match name {
            "API_KEYS" => Some("key".into()),
            "POLICY_URL" => Some(OsString::from_vec(vec![0xff])),
            _ => None,
        };
        let error = Config::read(&Source(&source)).err().unwrap();
        assert!(error.contains("POLICY_URL"), "{error}");
    }
}
