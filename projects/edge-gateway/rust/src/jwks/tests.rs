use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

use axum::{Json, Router, http::StatusCode, routing::get};
use serde_json::json;
use tokio::{task::JoinSet, time::sleep};

use super::*;

#[derive(Default)]
struct Provider {
    requests: AtomicUsize,
    down: AtomicBool,
    slow: AtomicBool,
}

/// 起一个只发布 key-1 的身份服务，返回指向它的缓存。
async fn cache(timing: Timing) -> (JwksCache, Arc<Provider>) {
    let provider = Arc::new(Provider::default());
    let shared = provider.clone();
    let router = Router::new().route(
        "/jwks",
        get(move || async move {
            shared.requests.fetch_add(1, Ordering::SeqCst);
            if shared.slow.load(Ordering::SeqCst) {
                sleep(Duration::from_millis(300)).await;
            }
            if shared.down.load(Ordering::SeqCst) {
                return Err(StatusCode::SERVICE_UNAVAILABLE);
            }
            Ok(Json(json!({"keys": [rsa("key-1")]})))
        }),
    );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}/jwks", listener.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(listener, router).await });
    let config = JwksConfig {
        url: url.parse().unwrap(),
        proxy: None,
    };
    let cache = JwksCache {
        timing,
        ..JwksCache::new(&config)
    };
    (cache, provider)
}

fn rsa(kid: &str) -> Value {
    json!({"kty": "RSA", "kid": kid, "n": "AQAB", "e": "AQAB"})
}

impl Provider {
    fn requests(&self) -> usize {
        self.requests.load(Ordering::SeqCst)
    }
}

#[test]
fn skips_keys_that_cannot_verify_rs256() {
    let mut encryption = rsa("encryption");
    encryption["use"] = json!("enc");
    let mut other_algorithm = rsa("rs512");
    other_algorithm["alg"] = json!("RS512");
    let mut signing = rsa("signing");
    signing["use"] = json!("sig");
    signing["alg"] = json!("RS256");
    let body = json!({"keys": [
        {"kty": "EC", "crv": "P-256", "kid": "ec", "x": "AQ", "y": "AQ"},
        {"kty": "RSA", "kid": "no-modulus"},
        {"kty": "future"},
        "not-an-object",
        encryption,
        other_algorithm,
        signing,
        rsa("plain"),
    ]});
    let keys = parse_keys(&serde_json::to_vec(&body).unwrap()).unwrap();
    let mut kids: Vec<_> = keys.into_keys().collect();
    kids.sort();
    assert_eq!(kids, ["plain", "signing"]);
    assert!(parse_keys(b"{}").is_err());
}

#[tokio::test]
async fn unknown_kids_trigger_one_refresh_per_interval() {
    let interval = Duration::from_millis(400);
    let (cache, provider) = cache(Timing {
        unknown_interval: interval,
        ..TIMING
    })
    .await;
    cache.key("key-1").await.unwrap();
    assert_eq!(provider.requests(), 1);

    for round in 1..=2 {
        let mut requests = JoinSet::new();
        for index in 0..100 {
            let cache = cache.clone();
            requests.spawn(async move { cache.key(&format!("random-{index}")).await });
        }
        while let Some(result) = requests.join_next().await {
            assert_eq!(result.unwrap(), Err(KeyError::Unknown));
        }
        assert_eq!(provider.requests(), 1 + round);
        cache.key("key-1").await.unwrap();
        sleep(interval).await;
    }
}

#[tokio::test]
async fn dropping_the_request_does_not_bypass_the_interval() {
    let (cache, provider) = cache(TIMING).await;
    cache.key("key-1").await.unwrap();
    provider.slow.store(true, Ordering::SeqCst);
    for index in 0..5 {
        let kid = format!("random-{index}");
        let abandoned = tokio::time::timeout(Duration::from_millis(20), cache.key(&kid));
        assert!(abandoned.await.is_err());
    }
    sleep(Duration::from_millis(500)).await;
    assert_eq!(cache.key("random").await, Err(KeyError::Unknown));
    assert_eq!(provider.requests(), 2);
}

#[tokio::test]
async fn keeps_using_expired_keys_while_the_provider_is_down() {
    let (cache, provider) = cache(Timing {
        fresh: Duration::from_millis(50),
        usable: Duration::from_millis(1_000),
        failure_backoff: Duration::from_millis(200),
        ..TIMING
    })
    .await;
    cache.key("key-1").await.unwrap();
    provider.down.store(true, Ordering::SeqCst);
    sleep(Duration::from_millis(100)).await;

    assert!(cache.key("key-1").await.is_ok());
    assert_eq!(cache.key("key-2").await, Err(KeyError::Unavailable));
    assert_eq!(provider.requests(), 2);

    sleep(Duration::from_millis(1_000)).await;
    assert_eq!(cache.key("key-1").await, Err(KeyError::Unavailable));

    provider.down.store(false, Ordering::SeqCst);
    sleep(Duration::from_millis(250)).await;
    assert!(cache.key("key-1").await.is_ok());
}

#[tokio::test]
async fn serves_expired_key_while_another_request_refreshes() {
    let (cache, provider) = cache(Timing {
        fresh: Duration::from_millis(50),
        ..TIMING
    })
    .await;
    cache.key("key-1").await.unwrap();
    sleep(Duration::from_millis(100)).await;
    provider.slow.store(true, Ordering::SeqCst);
    let refreshing = tokio::spawn({
        let cache = cache.clone();
        async move { cache.key("key-1").await }
    });
    sleep(Duration::from_millis(50)).await;
    let started = Instant::now();
    assert!(cache.key("key-1").await.is_ok());
    assert!(started.elapsed() < Duration::from_millis(150));
    assert!(refreshing.await.unwrap().is_ok());
    assert_eq!(provider.requests(), 2);
}

#[test]
fn proxy_is_ignored_for_loopback_providers() {
    for (url, loopback) in [
        ("http://127.0.0.1:4080/jwks", true),
        ("http://[::1]:4080/jwks", true),
        ("http://localhost/jwks", true),
        ("https://login.example.com/jwks", false),
        ("https://localhost.example.com/jwks", false),
    ] {
        assert_eq!(is_loopback(&url.parse().unwrap()), loopback, "{url}");
    }
}
