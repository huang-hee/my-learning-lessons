use std::{
    collections::HashMap,
    sync::Arc,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use axum::http::{HeaderMap, header};
use jsonwebtoken::{Algorithm, DecodingKey, Validation, decode, decode_header};
use serde::{Deserialize, Serialize};
use tokio::sync::RwLock;

use crate::config::{Config, sha256};

#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
pub struct AuthContext {
    pub subject: String,
    pub tenant_id: String,
    pub scopes: Vec<String>,
    pub method: &'static str,
}

#[derive(Clone)]
pub struct Authenticator {
    config: Arc<Config>,
    client: reqwest::Client,
    cache: Arc<RwLock<Option<CachedJwks>>>,
}

#[derive(Clone)]
struct CachedJwks {
    keys: HashMap<String, Jwk>,
    expires_at: SystemTime,
}

#[derive(Clone, Deserialize)]
struct Jwks {
    keys: Vec<Jwk>,
}

#[derive(Clone, Deserialize)]
struct Jwk {
    kid: String,
    kty: String,
    n: String,
    e: String,
    alg: Option<String>,
}

#[derive(Clone, Debug, Deserialize)]
struct Claims {
    sub: String,
    iss: String,
    aud: Audience,
    exp: usize,
    #[serde(default)]
    nbf: Option<usize>,
    #[serde(default)]
    tenant_id: Option<String>,
    #[serde(default)]
    scope: Option<String>,
    #[serde(default)]
    scopes: Vec<String>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(untagged)]
enum Audience {
    One(String),
    Many(Vec<String>),
}

impl Audience {
    fn contains(&self, expected: &str) -> bool {
        match self {
            Self::One(value) => value == expected,
            Self::Many(values) => values.iter().any(|value| value == expected),
        }
    }
}

impl Authenticator {
    pub fn new(config: Config) -> Self {
        Self {
            config: Arc::new(config),
            client: reqwest::Client::builder()
                .timeout(Duration::from_secs(5))
                .build()
                .expect("固定的 JWKS 客户端配置必须有效"),
            cache: Arc::new(RwLock::new(None)),
        }
    }

    pub async fn authenticate(&self, headers: &HeaderMap) -> Result<AuthContext, &'static str> {
        let token = bearer(headers).ok_or("unauthorized")?;
        let token_hash = sha256(token);
        if self.config.api_key_hashes.contains(&token_hash) {
            return Ok(AuthContext {
                subject: format!("api-key:{}", &token_hash[..12]),
                tenant_id: "api-key".into(),
                scopes: vec!["runs:read".into()],
                method: "api_key",
            });
        }
        if self.config.demo_key_hash.as_ref() == Some(&token_hash) {
            return Ok(AuthContext {
                subject: format!("g2-demo:{}", &token_hash[..12]),
                tenant_id: "g2-demo".into(),
                scopes: ["runs:read", "runs:write", "approvals:write"]
                    .into_iter()
                    .map(str::to_owned)
                    .collect(),
                method: "api_key",
            });
        }
        if self.config.jwks_url.is_some() {
            return self.authenticate_jwt(token).await;
        }
        Err("unauthorized")
    }

    async fn authenticate_jwt(&self, token: &str) -> Result<AuthContext, &'static str> {
        let header = decode_header(token).map_err(|_| "unauthorized")?;
        if header.alg != Algorithm::RS256 {
            return Err("unauthorized");
        }
        let kid = header.kid.ok_or("unauthorized")?;
        let jwk = self.get_jwk(&kid).await.ok_or("unauthorized")?;
        if jwk.kty != "RSA"
            || jwk
                .alg
                .as_deref()
                .is_some_and(|algorithm| algorithm != "RS256")
        {
            return Err("unauthorized");
        }
        let key = DecodingKey::from_rsa_components(&jwk.n, &jwk.e).map_err(|_| "unauthorized")?;
        let issuer = self.config.issuer.as_deref().ok_or("unauthorized")?;
        let audience = self.config.audience.as_deref().ok_or("unauthorized")?;
        let mut validation = Validation::new(Algorithm::RS256);
        validation.set_issuer(&[issuer]);
        validation.set_audience(&[audience]);
        let token_data = decode::<Claims>(token, &key, &validation).map_err(|_| "unauthorized")?;
        let claims = token_data.claims;
        let now = now();
        if claims.iss != issuer
            || !claims.aud.contains(audience)
            || claims.exp <= now
            || claims.nbf.is_some_and(|not_before| not_before > now)
            || !valid_identity(&claims.sub)
        {
            return Err("unauthorized");
        }
        let tenant_id = claims
            .tenant_id
            .filter(|tenant_id| valid_identity(tenant_id))
            .ok_or("unauthorized")?;
        let mut scopes = claims.scopes;
        if let Some(scope) = claims.scope {
            scopes.extend(scope.split_whitespace().map(str::to_owned));
        }
        scopes.sort();
        scopes.dedup();
        Ok(AuthContext {
            subject: claims.sub,
            tenant_id,
            scopes,
            method: "oidc",
        })
    }

    async fn get_jwk(&self, kid: &str) -> Option<Jwk> {
        if let Some(key) = self
            .cache
            .read()
            .await
            .as_ref()
            .filter(|cache| cache.expires_at > SystemTime::now())
            .and_then(|cache| cache.keys.get(kid))
        {
            return Some(key.clone());
        }
        let url = self.config.jwks_url.as_deref()?;
        let response = self
            .client
            .get(url)
            .send()
            .await
            .ok()?
            .error_for_status()
            .ok()?;
        let jwks = response.json::<Jwks>().await.ok()?;
        let keys = jwks
            .keys
            .into_iter()
            .map(|key| (key.kid.clone(), key))
            .collect();
        let cache = CachedJwks {
            keys,
            expires_at: SystemTime::now() + Duration::from_secs(300),
        };
        let result = cache.keys.get(kid).cloned();
        *self.cache.write().await = Some(cache);
        result
    }
}

fn bearer(headers: &HeaderMap) -> Option<&str> {
    let value = headers.get(header::AUTHORIZATION)?.to_str().ok()?;
    let (scheme, token) = value.split_once(' ')?;
    let token = token.trim_start_matches(' ');
    (scheme.eq_ignore_ascii_case("Bearer")
        && !token.is_empty()
        && !token.chars().any(char::is_whitespace))
    .then_some(token)
}

fn valid_identity(value: &str) -> bool {
    !value.trim().is_empty() && value.chars().count() <= 128
}

fn now() -> usize {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as usize
}

#[cfg(test)]
mod tests {
    use axum::http::HeaderValue;

    use super::*;

    fn config() -> Config {
        Config {
            host: "127.0.0.1".into(),
            port: 4070,
            api_key_hashes: [sha256("demo-key")].into_iter().collect(),
            demo_key_hash: None,
            jwks_url: None,
            issuer: None,
            audience: None,
            policy_url: None,
            policy_timeout: crate::config::DEFAULT_POLICY_TIMEOUT,
            policy_max_in_flight: crate::config::DEFAULT_POLICY_MAX_IN_FLIGHT,
            bff: None,
        }
    }

    #[tokio::test]
    async fn accepts_api_key_and_builds_context() {
        let authenticator = Authenticator::new(config());
        let mut headers = HeaderMap::new();
        headers.insert(
            header::AUTHORIZATION,
            HeaderValue::from_static("Bearer demo-key"),
        );

        let context = authenticator
            .authenticate(&headers)
            .await
            .expect("API Key 应通过");

        assert_eq!(context.tenant_id, "api-key");
        assert_eq!(context.method, "api_key");
        assert_eq!(context.scopes, ["runs:read"]);
    }

    #[tokio::test]
    async fn explicit_demo_key_has_write_scopes_without_upgrading_ordinary_api_keys() {
        let mut config = config();
        config.demo_key_hash = Some(sha256("g2-key"));
        config.api_key_hashes.insert(sha256("shared-key"));
        let authenticator = Authenticator::new(config.clone());

        let mut headers = HeaderMap::new();
        headers.insert(
            header::AUTHORIZATION,
            HeaderValue::from_static("Bearer g2-key"),
        );
        let demo = authenticator.authenticate(&headers).await.unwrap();
        assert_eq!(demo.tenant_id, "g2-demo");
        assert_eq!(demo.scopes, ["runs:read", "runs:write", "approvals:write"]);

        config.demo_key_hash = Some(sha256("shared-key"));
        let authenticator = Authenticator::new(config);
        headers.insert(
            header::AUTHORIZATION,
            HeaderValue::from_static("Bearer shared-key"),
        );
        let ordinary = authenticator.authenticate(&headers).await.unwrap();
        assert_eq!(ordinary.tenant_id, "api-key");
        assert_eq!(ordinary.scopes, ["runs:read"]);
    }

    #[tokio::test]
    async fn rejects_wrong_or_malformed_bearer_credentials() {
        let authenticator = Authenticator::new(config());
        for value in ["Bearer wrong", "Basic demo-key", "Bearer demo-key extra"] {
            let mut headers = HeaderMap::new();
            headers.insert(header::AUTHORIZATION, HeaderValue::from_static(value));
            assert_eq!(
                authenticator.authenticate(&headers).await,
                Err("unauthorized")
            );
        }
    }

    #[tokio::test]
    async fn accepts_multiple_spaces_between_scheme_and_credential() {
        let authenticator = Authenticator::new(config());
        let mut headers = HeaderMap::new();
        headers.insert(
            header::AUTHORIZATION,
            HeaderValue::from_static("Bearer   demo-key"),
        );

        assert!(authenticator.authenticate(&headers).await.is_ok());
    }

    #[test]
    fn audience_accepts_single_or_multiple_values() {
        assert!(Audience::One("workbench".into()).contains("workbench"));
        assert!(Audience::Many(vec!["other".into(), "workbench".into()]).contains("workbench"));
        assert!(!Audience::One("other".into()).contains("workbench"));
    }
}
