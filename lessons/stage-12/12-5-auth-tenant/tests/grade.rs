use axum::http::{HeaderMap,header::AUTHORIZATION};
use lesson_12_5_auth_tenant::{authenticate,Verifier};
#[test] fn bearer_token_builds_context(){ let mut h=HeaderMap::new(); h.insert(AUTHORIZATION,"Bearer demo-alice".parse().unwrap()); let c=authenticate(&h,&Verifier::demo()).unwrap(); assert_eq!(c.subject,"alice"); }
#[test] fn tenant_is_present(){ let mut h=HeaderMap::new(); h.insert(AUTHORIZATION,"Bearer demo-alice".parse().unwrap()); assert_eq!(authenticate(&h,&Verifier::demo()).unwrap().tenant,"acme"); }
#[test] fn scope_is_preserved(){ let mut h=HeaderMap::new(); h.insert(AUTHORIZATION,"Bearer demo-admin".parse().unwrap()); assert!(authenticate(&h,&Verifier::demo()).unwrap().scopes.contains(&"runs:write".to_string())); }
#[test] fn missing_header_is_unauthorized(){ assert!(authenticate(&HeaderMap::new(),&Verifier::demo()).is_err()); }
#[test] fn unknown_token_is_unauthorized(){ let mut h=HeaderMap::new(); h.insert(AUTHORIZATION,"Bearer stranger".parse().unwrap()); assert!(authenticate(&h,&Verifier::demo()).is_err()); }

#[test] fn bearer_allows_multiple_spaces(){ let mut h=HeaderMap::new(); h.insert(AUTHORIZATION,"Bearer   demo-alice".parse().unwrap()); assert_eq!(authenticate(&h,&Verifier::demo()).unwrap().subject,"alice"); }
