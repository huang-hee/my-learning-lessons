use std::{
    env, fs,
    io::Write,
    path::Path,
    process::{Command, Stdio},
};

use serde_json::{Value, json};
use stage12_desktop::{Action, LocalExpectation, LocalState, Store};

fn scoped(kind: &str, fields: Value) -> Value {
    let mut action = json!({"kind": kind, "workspaceId": "demo", "eventId": "receipt-1"});
    action
        .as_object_mut()
        .unwrap()
        .extend(fields.as_object().unwrap().clone());
    action
}

fn apply(store: &mut Store, kind: &str, fields: Value) -> Result<LocalState, &'static str> {
    store.apply(serde_json::from_value(scoped(kind, fields)).unwrap())
}

fn probe(path: &Path, action: Value) -> Value {
    let mut child = Command::new(env!("CARGO_BIN_EXE_desktop-probe"))
        .arg(path)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    writeln!(child.stdin.take().unwrap(), "{action}").unwrap();
    let output = child.wait_with_output().unwrap();
    assert!(output.status.success());
    serde_json::from_slice(&output.stdout).unwrap()
}

#[test]
fn restart_retains_device_id_original_key_and_text() {
    let directory = tempfile::tempdir().unwrap();
    let file = directory.path().join("desktop.sqlite3");

    let start = probe(&file, scoped("read", json!({})));
    assert!(uuid::Uuid::parse_str(start["deviceId"].as_str().unwrap()).is_ok());
    assert_eq!(start["version"], 0);
    assert_eq!(start["text"], "");
    let queued = probe(&file, scoped("save", json!({"text": "  原文 📝 " })));
    assert_eq!(queued["deviceId"], start["deviceId"]);
    assert_eq!(queued["pending"]["text"], "  原文 📝 ");
    assert_eq!(queued["pending"]["baseVersion"], 0);
    assert_eq!(
        probe(
            &file,
            scoped("refresh", json!({"version": 1, "text": "云端"}))
        ),
        queued,
    );
    let confirmed = probe(
        &file,
        scoped(
            "ack",
            json!({
                "key": queued["pending"]["key"], "version": 1, "text": "  原文 📝 ",
            }),
        ),
    );
    assert_eq!(confirmed["version"], 1);
    assert_eq!(confirmed["text"], "  原文 📝 ");
    assert!(confirmed["pending"].is_null());

    let isolated = probe(
        &file,
        json!({
            "kind": "read", "workspaceId": "other", "eventId": "receipt-1",
        }),
    );
    assert_eq!(isolated["version"], 0);
    assert_eq!(isolated["deviceId"], start["deviceId"]);
    assert!(fs::read(file).unwrap().starts_with(b"SQLite format 3\0"));
}

#[test]
fn conflict_requires_a_new_key_and_rejects_delayed_ack_for_previous_operation() {
    let mut store = Store::open(Path::new(":memory:")).unwrap();
    let queued = apply(&mut store, "save", json!({"text": "草稿"})).unwrap();
    let old_key = queued.pending.unwrap().key;
    assert!(apply(&mut store, "save", json!({"text": "覆盖"})).is_err());

    apply(
        &mut store,
        "conflict",
        json!({
            "key": old_key, "version": 2, "text": "同事核对过了",
        }),
    )
    .unwrap();
    apply(
        &mut store,
        "conflict",
        json!({
            "key": old_key, "version": 1, "text": "较早回执",
        }),
    )
    .unwrap();
    assert!(apply(&mut store, "merge", json!({"text": "      "})).is_err());
    let merged = apply(&mut store, "merge", json!({"text": "  双方都已核对  "})).unwrap();
    assert_eq!(merged.version, 2);
    assert_eq!(merged.text, "同事核对过了");
    let pending = merged.pending.unwrap();
    assert_ne!(pending.key, old_key);
    assert_eq!(pending.base_version, 2);
    assert!(merged.conflict.is_none());

    let delayed = apply(
        &mut store,
        "ack",
        json!({
            "key": old_key, "version": 1, "text": "草稿",
        }),
    )
    .unwrap();
    assert_eq!(delayed.pending.unwrap().key, pending.key);
    assert!(
        apply(
            &mut store,
            "ack",
            json!({
                "key": pending.key, "version": 3, "text": "另一个内容",
            })
        )
        .is_err()
    );

    let state = apply(
        &mut store,
        "conflict",
        json!({
            "key": pending.key, "version": 3, "text": "再次被同事更新",
        }),
    )
    .unwrap();
    assert_eq!(state.conflict.unwrap().version, 3);
    let accepted = apply(&mut store, "accept", json!({})).unwrap();
    assert_eq!(accepted.version, 3);
    assert_eq!(accepted.text, "再次被同事更新");
    assert!(accepted.pending.is_none());
    assert!(accepted.conflict.is_none());
    let refreshed = apply(
        &mut store,
        "refresh",
        json!({
            "version": 2, "text": "延迟响应",
        }),
    )
    .unwrap();
    assert_eq!(refreshed.version, 3);
    assert_eq!(refreshed.text, accepted.text);
}

#[test]
fn concurrent_connections_cannot_overwrite_a_pending_draft() {
    let directory = tempfile::tempdir().unwrap();
    let file = directory.path().join("desktop.sqlite3");
    let mut first = Store::open(&file).unwrap();
    let mut second = Store::open(&file).unwrap();
    std::thread::scope(|thread| {
        let first = thread.spawn(|| apply(&mut first, "save", json!({"text": "甲"})));
        let second = apply(&mut second, "save", json!({"text": "乙"}));
        assert_ne!(first.join().unwrap().is_ok(), second.is_ok());
    });
}

#[test]
fn matching_ack_cannot_resolve_an_existing_conflict() {
    let directory = tempfile::tempdir().unwrap();
    let file = directory.path().join("desktop.sqlite3");
    let mut first = Store::open(&file).unwrap();
    let mut second = Store::open(&file).unwrap();
    let queued = apply(&mut first, "save", json!({"text": "先发出的草稿"})).unwrap();
    let pending = queued.pending.unwrap();
    let conflict = apply(
        &mut second,
        "conflict",
        json!({
            "key": pending.key, "version": 2, "text": "随后看到的云端更新",
        }),
    )
    .unwrap();

    let result = apply(
        &mut first,
        "ack",
        json!({
            "key": pending.key, "version": pending.base_version + 1, "text": pending.text,
        }),
    )
    .unwrap();
    assert_eq!(result.version, pending.base_version);
    assert_eq!(result.pending.unwrap().key, pending.key);
    assert_eq!(result.conflict, conflict.conflict);

    let accepted = second
        .apply_guarded(
            serde_json::from_value(scoped("accept", json!({}))).unwrap(),
            Some(LocalExpectation::from(&conflict)),
        )
        .unwrap();
    assert_eq!(accepted.version, 2);
    assert!(accepted.pending.is_none() && accepted.conflict.is_none());
}

#[test]
fn guarded_save_rejects_a_baseline_refreshed_by_another_connection() {
    let directory = tempfile::tempdir().unwrap();
    let file = directory.path().join("desktop.sqlite3");
    let mut first = Store::open(&file).unwrap();
    let mut second = Store::open(&file).unwrap();
    let original = apply(&mut first, "read", json!({})).unwrap();
    let save =
        || serde_json::from_value(scoped("save", json!({"text": "编辑于初始版本"}))).unwrap();
    assert_eq!(
        first.apply_guarded(save(), None).err(),
        Some("draft_expectation_required")
    );

    let fresh = apply(
        &mut second,
        "refresh",
        json!({"version": 2, "text": "刚从云端刷新"}),
    )
    .unwrap();
    assert_eq!(
        first
            .apply_guarded(save(), Some(LocalExpectation::from(&original)))
            .err(),
        Some("draft_changed")
    );
    let after = apply(&mut first, "read", json!({})).unwrap();
    assert_eq!(after.version, fresh.version);
    assert_eq!(after.text, fresh.text);
    assert!(after.pending.is_none());

    let expected = serde_json::from_value(json!({
        "version": 2, "text": "刚从云端刷新", "pendingKey": null, "conflict": null,
    }))
    .unwrap();
    let after = first.apply_guarded(save(), Some(expected)).unwrap();
    assert_eq!(after.pending.unwrap().base_version, 2);
}

#[test]
fn guarded_resolution_rejects_conflict_replaced_by_another_connection() {
    let directory = tempfile::tempdir().unwrap();
    let file = directory.path().join("desktop.sqlite3");
    let mut first = Store::open(&file).unwrap();
    let mut second = Store::open(&file).unwrap();
    let queued = apply(&mut first, "save", json!({"text": "原草稿"})).unwrap();
    let key = queued.pending.unwrap().key;
    let original = apply(
        &mut first,
        "conflict",
        json!({
            "key": key, "version": 1, "text": "最早看到的冲突",
        }),
    )
    .unwrap();

    let fresh = apply(
        &mut second,
        "conflict",
        json!({
            "key": key, "version": 2, "text": "后来看到的冲突",
        }),
    )
    .unwrap();
    for (kind, fields) in [
        ("accept", json!({})),
        ("merge", json!({"text": "合并旧草稿"})),
    ] {
        let action = serde_json::from_value(scoped(kind, fields)).unwrap();
        assert_eq!(
            first
                .apply_guarded(action, Some(LocalExpectation::from(&original)))
                .err(),
            Some("draft_changed"),
        );
    }
    let after = apply(&mut first, "read", json!({})).unwrap();
    assert_eq!(after.pending.unwrap().key, key);
    assert_eq!(after.conflict, fresh.conflict);
    let merged = first
        .apply_guarded(
            serde_json::from_value(scoped("merge", json!({"text": "合并新内容"}))).unwrap(),
            Some(LocalExpectation::from(&fresh)),
        )
        .unwrap();
    assert_eq!(merged.version, 2);
    assert_ne!(merged.pending.unwrap().key, key);
    assert!(merged.conflict.is_none());
}

#[test]
fn validates_scope_text_and_headless_export() {
    let mut store = Store::open(Path::new(":memory:")).unwrap();
    for text in ["\u{feff} \n".into(), "📝".repeat(501)] {
        assert!(apply(&mut store, "save", json!({"text": text})).is_err());
    }
    assert!(apply(&mut store, "save", json!({"text": "📝".repeat(500)})).is_ok());
    assert!(apply(&mut store, "export", json!({})).is_err());
    assert!(serde_json::from_value::<Action>(scoped("export", json!({"path": "/other"}))).is_err());
    let scope = Action::Read {
        workspace_id: "../outside".into(),
        event_id: "receipt-1".into(),
    };
    assert!(store.apply(scope).is_err());
}
