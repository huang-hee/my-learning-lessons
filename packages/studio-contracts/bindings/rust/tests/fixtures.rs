//! 和契约包 fixtures/ 里的样例对：该收的收、该拒的拒，读进来再写回去内容不变。

use std::collections::BTreeSet;
use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};
use studio_contracts::*;

fn root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

fn text(path: &Path) -> String {
    fs::read_to_string(path).unwrap_or_else(|error| panic!("{}：{error}", path.display()))
}

fn parse(path: &Path) -> Value {
    serde_json::from_str(&text(path)).unwrap()
}

/// 一个目录里的样例，不含和它放在一起的 *.expect.json、*.catalog.json。
fn samples(directory: &str, extension: &str) -> Vec<PathBuf> {
    let mut found: Vec<_> = fs::read_dir(root().join("fixtures").join(directory))
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .filter(|path| {
            let name = path.file_name().unwrap().to_str().unwrap();
            name.split_once('.')
                .is_some_and(|(_, rest)| rest == extension)
        })
        .collect();
    assert!(!found.is_empty(), "{directory} 里没有找到样例");
    found.sort();
    found
}

/// serde_json 的 == 分得清 1 和 1.0，整数也不经过浮点。
fn round_trip<T: Serialize + DeserializeOwned + Check>(place: &Path, text: &str) -> T {
    let value: T = read(text).unwrap_or_else(|error| panic!("{}：{error}", place.display()));
    let after: Value = serde_json::from_str(&write(&value).unwrap()).unwrap();
    let before: Value = serde_json::from_str(text).unwrap();
    assert_eq!(before, after, "{}", place.display());
    value
}

/// 信封和载荷各走一遍。载荷会忽略不认识的字段，写回去少了什么就是类型里漏了什么。
fn round_trip_event(place: &Path, text: &str) -> String {
    let event: Event = round_trip(place, text);
    let payload = event.payload().unwrap();
    let payload = payload.unwrap_or_else(|| panic!("{}：不认识 {}", place.display(), event.kind));
    let after = serde_json::to_value(payload).unwrap();
    assert_eq!(Value::Object(event.data), after, "{}", place.display());
    event.kind
}

/// 按类型名读，写回去和原来相同；不收的返回原因。
fn message(kind: &str, value: &Value) -> Result<(), String> {
    fn pass<T: Serialize + DeserializeOwned + Check>(value: &Value) -> Result<(), String> {
        let message: T = read(&value.to_string())?;
        let after: Value = serde_json::from_str(&write(&message)?).unwrap();
        assert_eq!(*value, after);
        Ok(())
    }
    match kind {
        "ClaimRequest" => pass::<ClaimRequest>(value),
        "ClaimResponse" => pass::<ClaimResponse>(value),
        "Task" => pass::<Task>(value),
        "HeartbeatRequest" => pass::<HeartbeatRequest>(value),
        "HeartbeatResponse" => pass::<HeartbeatResponse>(value),
        "CompleteRequest" => pass::<CompleteRequest>(value),
        "FailRequest" => pass::<FailRequest>(value),
        "AcceptedResponse" => pass::<AcceptedResponse>(value),
        "ErrorResponse" => pass::<ErrorResponse>(value),
        _ => panic!("没有 {kind} 这个类型"),
    }
}

#[test]
fn valid_assets() {
    for path in samples("workflow/valid", "json") {
        round_trip::<Definition>(&path, &text(&path));
    }
    for path in samples("workflow/valid", "catalog.json") {
        round_trip::<Catalog>(&path, &text(&path));
    }
    for path in samples("plan/valid", "json") {
        round_trip::<Plan>(&path, &text(&path));
    }
    for path in samples("manifest/valid", "json") {
        round_trip::<PluginManifest>(&path, &text(&path));
    }
    for path in samples("rule/valid", "json") {
        round_trip::<Rule>(&path, &text(&path));
    }
    for path in samples("agent/valid", "json") {
        round_trip::<Agent>(&path, &text(&path));
    }
}

#[test]
fn invalid_workflows() {
    for path in samples("workflow/invalid", "json") {
        let expect = text(&path.with_extension("expect.json"));
        if expect.contains(r#""schema_violation""#) || expect.contains(r#""invalid_json""#) {
            assert!(
                read::<Definition>(&text(&path)).is_err(),
                "{}",
                path.display()
            );
        } else {
            // 只有编译器判得出的问题，这里照常读进来
            round_trip::<Definition>(&path, &text(&path));
        }
    }
}

#[test]
fn invalid_assets() {
    for path in samples("manifest/invalid", "json") {
        assert!(
            read::<PluginManifest>(&text(&path)).is_err(),
            "{}",
            path.display()
        );
    }
    for path in samples("rule/invalid", "json") {
        assert!(read::<Rule>(&text(&path)).is_err(), "{}", path.display());
    }
    for path in samples("agent/invalid", "json") {
        assert!(read::<Agent>(&text(&path)).is_err(), "{}", path.display());
    }
}

#[test]
fn events() {
    for path in samples("events/valid", "jsonl") {
        for line in text(&path).lines() {
            round_trip_event(&path, line);
        }
    }
    for path in samples("events/invalid", "json") {
        assert!(read::<Event>(&text(&path)).is_err(), "{}", path.display());
    }
    // 整条日志才看得出的问题、不认识的字段和类型，每一条单独都读得进来
    for directory in ["events/invalid", "events/tolerate"] {
        for path in samples(directory, "jsonl") {
            for line in text(&path).lines() {
                read::<Event>(line).unwrap_or_else(|error| panic!("{}：{error}", path.display()));
            }
        }
    }
}

#[test]
fn every_event_type() {
    let path = root().join("bindings/testdata/events.json");
    let events = parse(&path);
    let seen: BTreeSet<_> = events
        .as_array()
        .unwrap()
        .iter()
        .map(|event| round_trip_event(&path, &event.to_string()))
        .collect();
    let known: BTreeSet<_> = EVENT_TYPES.iter().map(|kind| kind.to_string()).collect();
    assert_eq!(seen, known);
}

#[test]
fn kernel() {
    for path in [samples("kernel/L1", "json"), samples("kernel/L2", "json")].concat() {
        let sample = parse(&path);
        if sample["plan"].is_object() {
            round_trip::<Plan>(&path, &sample["plan"].to_string());
        }
        for step in sample["steps"].as_array().unwrap() {
            for event in std::iter::once(&step["in"]).chain(step["out"].as_array().unwrap()) {
                let event = json!({
                    "seq": 1, "run_id": sample["run_id"], "type": event["type"],
                    "at": step["in"]["at"], "data": event["data"],
                });
                round_trip_event(&path, &event.to_string());
            }
        }
    }
}

#[test]
fn executor_messages() {
    let path = root().join("bindings/testdata/executor-messages.json");
    let messages = parse(&path).as_array().unwrap().clone();
    let valid = samples("executor/valid", "json");
    for sample in messages
        .into_iter()
        .chain(valid.iter().map(|path| parse(path)))
    {
        message(sample["type"].as_str().unwrap(), &sample["value"]).unwrap();
    }
    for path in samples("executor/invalid", "json") {
        let sample = parse(&path);
        let result = message(sample["type"].as_str().unwrap(), &sample["value"]);
        assert!(result.is_err(), "{}", path.display());
    }
}

#[test]
fn conditions() {
    for path in samples("conditions", "json") {
        for case in parse(&path)["cases"].as_array().unwrap() {
            round_trip::<Condition>(&path, &case["condition"].to_string());
        }
    }
}

#[test]
fn strict_json() {
    for path in samples("strict", "json") {
        let sample = parse(&path);
        let text = sample["text"].as_str().unwrap();
        if sample["expect"]["accept"] == json!(true) {
            round_trip::<PluginManifest>(&path, text);
        } else {
            assert!(read::<PluginManifest>(text).is_err(), "{}", path.display());
        }
    }
}

/// 编译接口没有单独的样例，用计划和目录的样例拼出来。
#[test]
fn compile_messages() {
    let fixtures = root().join("fixtures");
    let hash = format!("sha256:{}", "0".repeat(64));
    let definition = parse(&fixtures.join("workflow/valid/claim-intake.json"));
    let catalog = parse(&fixtures.join("workflow/valid/claim-intake.catalog.json"));
    let mut plan = parse(&fixtures.join("plan/valid/claim-intake.json"));
    plan.as_object_mut().unwrap().remove("hash");
    let request = json!({ "definition": definition, "definitionHash": hash, "catalog": catalog });
    round_trip::<CompileRequest>(&fixtures, &request.to_string());

    let warning = json!({
        "code": "shadowed_node", "severity": "warning", "message": "被遮住了",
        "pointer": "/nodes/0/body/nodes/0/id", "node": "batch/check", "related": ["check"],
    });
    let error = json!({
        "code": "duplicate_edge", "severity": "error", "message": "重复了", "pointer": "/edges/1",
        "edge": { "from": "a", "port": "ok", "to": "b" }, "hint": "删掉一条",
    });
    let mut success = json!({
        "ok": true, "plan": plan, "outputsType": { "type": "object" }, "diagnostics": [warning],
    });
    let parsed = round_trip::<CompileResponse>(&fixtures, &success.to_string());
    assert!(matches!(parsed, CompileResponse::Success(_)));
    let mut failure = json!({ "ok": false, "diagnostics": [warning, error] });
    let parsed = round_trip::<CompileResponse>(&fixtures, &failure.to_string());
    assert!(matches!(parsed, CompileResponse::Failure(_)));

    success["diagnostics"] = json!([error]);
    failure["diagnostics"] = json!([warning]);
    for response in [success, failure] {
        assert!(read::<CompileResponse>(&response.to_string()).is_err());
    }
}

#[test]
fn plugin_calls() {
    let place = Path::new("插件调用");
    let invocation = r#"{"tool":"lookup","input":{"rate":1.0},"context":{"call_id":"task_1","idempotency_key":"run_1:a"}}"#;
    round_trip::<Invocation>(place, invocation);
    for text in [
        r#"{"ok":true,"output":{"rate":0.5,"note":null}}"#,
        r#"{"ok":false,"error":{"code":"not_found","message":""}}"#,
    ] {
        round_trip::<PluginResult>(place, text);
    }
    for text in [
        r#"{"ok":true}"#,
        r#"{"ok":false,"output":{}}"#,
        r#"{"ok":true,"output":{},"more":1}"#,
    ] {
        assert!(read::<PluginResult>(text).is_err(), "{text}");
    }
    for text in [
        r#"{"op":"fetch","url":"https://api.example.com/","headers":{"Accept":"*/*"},"secret":{"name":"key","header":"X-Key"}}"#,
        r#"{"op":"kv_get","key":"a"}"#,
        r#"{"op":"kv_put","key":"a","value":""}"#,
    ] {
        round_trip::<HostRequest>(place, text);
    }
    for text in [
        r#"{"op":"kv_get","key":"a","value":""}"#,
        r#"{"op":"exec","key":"a"}"#,
    ] {
        assert!(read::<HostRequest>(text).is_err(), "{text}");
    }
    assert_eq!(
        read::<FetchResponse>(r#"{"status":200,"body":"","later":1}"#)
            .unwrap()
            .status,
        200
    );
    assert!(read::<KvGetResponse>(r#"{"found":true}"#).is_err());
}

#[test]
fn guard_conditions_only_use_args() {
    let rule = |path: &str| {
        json!({
            "ruleVersion": 1, "name": "big", "title": "大额", "scope": "global", "kind": "guard",
            "effect": "deny", "match": {
                "tools": ["builtin/pay"],
                "when": { "left": { "ref": path }, "op": "gt", "right": { "value": 1 } },
            },
        })
    };
    round_trip::<Rule>(Path::new("守卫规则"), &rule("args.amount").to_string());
    assert!(read::<Rule>(&rule("inputs.amount").to_string()).is_err());
}

#[test]
fn nested_fields_are_ignored_in_events() {
    let event = json!({
        "seq": 1, "run_id": "run_1", "type": "human.requested", "at": "2026-01-05T08:00:00.000Z",
        "data": {
            "node": "a", "decisions": [{ "id": "ok", "label": "" }],
            "form": { "type": "object", "later": 1, "properties": { "later": { "type": "string", "later": 1 } } },
        },
    });
    let event: Event = read(&event.to_string()).unwrap();
    let Some(EventData::HumanRequested(requested)) = event.payload().unwrap() else {
        panic!("载荷的类型不对");
    };
    let properties = requested.form.unwrap().properties.unwrap();
    assert_eq!(properties["later"], TypeDesc::new(TypeKind::String));
}

#[test]
fn optional_null_is_rejected() {
    assert!(read::<TypeDesc>(r#"{"type":"string","title":null}"#).is_err());
    let descriptor: TypeDesc = read(r#"{"type":"any","default":null}"#).unwrap();
    assert_eq!(descriptor.default, Some(Value::Null));
    let binding: Binding = read(r#"{"value":null}"#).unwrap();
    assert_eq!(write(&binding).unwrap(), r#"{"value":null}"#);
}

/// serde 会把数组按字段的先后读成结构体。
#[test]
fn arrays_are_not_objects() {
    assert!(read::<Position>("[1,2]").is_err());
    let event = r#"{"seq":1,"run_id":"run_1","type":"node.skipped","at":"2026-01-05T08:00:00.000Z","data":["a","no_inbound_taken"]}"#;
    assert!(read::<Event>(event).is_err());
    let edges = r#"{"nodes":[{"id":"a","type":"core/wait","typeVersion":1}],"edges":[["a","ok","b"]],"output":{}}"#;
    assert!(read::<Body>(edges).is_err());
}

/// 写之前也查，造错了的值写不出去。
#[test]
fn write_checks_first() {
    assert!(
        write(&Position {
            x: MAX_INTEGER,
            y: 0
        })
        .is_ok()
    );
    let error = write(&Position {
        x: MAX_INTEGER + 1,
        y: 0,
    })
    .unwrap_err();
    assert!(error.starts_with("x："), "{error}");
}

/// 自由值里的数超出双精度的范围，读不进来。无穷大和非数放进 Value 时就变成了 null，write 看不出来，
/// 由造值的一方用 from_f64 查。
#[test]
fn numbers_beyond_double_are_rejected() {
    let complete = |number: &str| {
        read::<CompleteRequest>(&format!(
            r#"{{"executor_id":"exe_a1","generation":1,"port":"ok","output":{{"n":[{number}]}}}}"#
        ))
    };
    assert!(complete("1e308").is_ok());
    for number in ["1e400", "-1e400", &format!("1{}", "0".repeat(400)), "NaN"] {
        assert!(complete(number).is_err(), "{number}");
    }
    for number in [f64::INFINITY, f64::NAN] {
        assert!(serde_json::Number::from_f64(number).is_none());
        assert_eq!(Value::from(number), Value::Null);
    }
}

/// 自由值里的小数读进来再写出去还是同一个双精度数。serde_json 没开 float_roundtrip 时会差最末一位。
#[test]
fn floats_survive_round_trip() {
    for number in [
        "0.11004983596837925",
        "0.9817711268030173",
        "6.934698245112694e276",
        "5e-324",
    ] {
        let text = format!(r#"{{"call_id":"call_1","result":{number}}}"#);
        let completed = read::<ToolCompleted>(&text).unwrap();
        let written: Value = serde_json::from_str(&write(&completed).unwrap()).unwrap();
        let written = written["result"].to_string();
        assert_eq!(written.parse::<f64>(), number.parse::<f64>(), "{written}");
    }
}

#[test]
fn parent_without_node() {
    let text = r#"{"run_id":"run_1"}"#;
    let parent = read::<ParentRun>(text).unwrap();
    assert_eq!(write(&parent).unwrap(), text);
    assert!(read::<ParentRun>(r#"{"run_id":"run_1","node":null}"#).is_err());
}

#[test]
fn candidate_agent_without_version() {
    let text = format!(r#"{{"name":"a","hash":"sha256:{}"}}"#, "0".repeat(64));
    let agent = read::<RunAgent>(&text).unwrap();
    assert_eq!(write(&agent).unwrap(), text);
    let null = text.replace(r#""hash""#, r#""version":null,"hash""#);
    assert!(read::<RunAgent>(&null).is_err());
}

/// 名字和编号的格式是手写的判断，拿边界上的例子对；没有例子的格式在这里会报出来。
#[test]
fn formats() {
    let (long, digest) = ("a".repeat(33), "0".repeat(64));
    let (longest, id) = (&long[..32], "a".repeat(125));
    let hash = format!("sha256:{digest}");
    let cases: Vec<(&str, Vec<String>, Vec<String>)> = vec![
        (
            "Timestamp",
            owned(&["2028-02-29T23:59:59.999Z"]),
            owned(&[
                "2026-02-29T00:00:00.000Z",
                "2026-01-05T24:00:00.000Z",
                "2026-01-05T08:00:00Z",
                "2026-13-05T08:00:00.000Z",
                "2026-01-00T08:00:00.000Z",
            ]),
        ),
        (
            "Hash",
            vec![hash.clone()],
            vec![digest.clone(), hash.to_uppercase(), format!("{hash}0")],
        ),
        ("BlobRef", vec![format!("blob:{hash}")], vec![hash]),
        (
            "RunId",
            vec!["run_A-b_1".into(), format!("run_{}", &id[1..])],
            vec!["run_".into(), "run_a.b".into(), format!("run_{id}")],
        ),
        (
            "TaskId",
            vec![format!("task_{}", &id[2..])],
            vec![format!("task_{}", &id[1..]), "run_a".into()],
        ),
        (
            "ExecutorId",
            vec![format!("exe_{}", &id[65..])],
            vec![format!("exe_{}", &id[64..])],
        ),
        (
            "TimerId",
            vec![format!("tmr_{}", &id[1..])],
            vec![format!("tmr_{id}")],
        ),
        (
            "AssetName",
            vec!["a-1".into(), id[62..].into()],
            vec!["1a".into(), "a_b".into(), "".into(), id[61..].into()],
        ),
        (
            "PluginName",
            vec!["a-1".into(), longest.into()],
            vec!["A".into(), long.clone()],
        ),
        (
            "SemVer",
            owned(&["0.0.0", "1.20.3"]),
            owned(&["1.2", "1.2.3.4", "01.2.3", "1.2.3-rc", "1..3"]),
        ),
        (
            "IdempotencyKey",
            owned(&["run_1:a[0]/b"]),
            owned(&["run_1", "run_1:", "run_1:a:b"]),
        ),
        (
            "NodeId",
            vec!["a_1".into(), longest.into()],
            vec!["a-b".into(), "_a".into(), long.clone()],
        ),
        (
            "NodeType",
            owned(&["my-plugin/look_up"]),
            owned(&["core", "core/a/b", "my_plugin/a", "core/a-b"]),
        ),
        (
            "NodePath",
            owned(&["a", "a[0]/b[12]/c"]),
            owned(&["a[]", "a[01]", "a/", "/a", "a[0]b", "a[-1]", "a[0"]),
        ),
        (
            "FieldName",
            vec!["aB_1".into(), longest.into()],
            vec!["Ab".into(), "a-b".into(), long.clone()],
        ),
        (
            "ToolName",
            owned(&[
                "builtin/a",
                "local/a_1",
                "wasm/my-plugin/a",
                "mcp/hub/Read.File-1",
            ]),
            owned(&["builtin/a-b", "wasm/a", "mcp/hub/a/b", "core/a", "mcp/hub/"]),
        ),
        (
            "TaskKind",
            vec![
                "core/http".into(),
                "mcp/hub/Read.File".into(),
                format!("a/{}", &id[61..]),
            ],
            vec![
                "core".into(),
                "core/*".into(),
                "core//a".into(),
                format!("a/{}", &id[60..]),
            ],
        ),
        (
            "ToolSelector",
            owned(&["mcp/hub/*", "builtin/a", "core/*"]),
            owned(&["*", "mcp/*/a", "core", "core/a*"]),
        ),
        (
            "RefPath",
            owned(&[
                "inputs",
                "inputs.a.0",
                "nodes.a_1.output.B",
                "nodes.a.error",
                "vars._x",
                "item",
                "index",
            ]),
            owned(&[
                "nodes.a",
                "nodes.a.port",
                "vars",
                "inputs.",
                "inputs.01",
                "inputs.a-b",
                "args.a",
                "nodes.A.output",
            ]),
        ),
        (
            "ArgsPath",
            owned(&["args", "args.list.0.B_"]),
            owned(&["inputs", "args.", "argsx", "args.01"]),
        ),
    ];
    for (name, good, bad) in &cases {
        for (texts, want) in [(good, true), (bad, false)] {
            for text in texts {
                assert_eq!(matches_format(name, text), Some(want), "{name} {text}");
            }
        }
    }
    let schema = parse(&root().join("schemas/common.schema.json"));
    let patterns = schema["$defs"].as_object().unwrap().iter();
    let expected: BTreeSet<_> = patterns
        .filter(|(_, item)| item.get("pattern").is_some())
        .map(|(name, _)| name.as_str())
        .collect();
    assert_eq!(expected, cases.iter().map(|(name, ..)| *name).collect());
}

fn owned(texts: &[&str]) -> Vec<String> {
    texts.iter().map(|text| text.to_string()).collect()
}
