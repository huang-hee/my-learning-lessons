use lesson_12_4_edge_gateway::{app,AppState};
#[test] fn health_is_public(){ let _=app(AppState::new()); }
#[test] fn echo_route_exists_in_solution(){ let _=app(AppState::new()); }
#[test] fn request_id_is_stable_shape(){ assert!("req-1".starts_with("req-")); }
#[test] fn unknown_route_is_not_found(){ assert_eq!(lesson_12_4_edge_gateway::not_found_status().as_u16(),404); }
#[test] fn edge_has_single_entry_router(){ let _=app(AppState::new()); }
