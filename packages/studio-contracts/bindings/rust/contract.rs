//! 智能体工作台契约的 Rust 类型：工作流定义、执行计划、编译接口和诊断、插件清单和插件调用、规则、
//! 智能体定义、运行事件、执行器协议。只依赖 serde（带 derive）和 serde_json（带 float_roundtrip：
//! 不开的话，自由值里的小数读进来会差最末一位）。
//!
//! 读用 [`read`]，写用 [`write()`]：serde 只管字段和类型，格式、范围这些约束由 [`Check`] 查，
//! 两个函数都会先查一遍。直接用 serde_json 读写会漏掉它们。
//!
//! 资产正文（定义、计划、清单、规则、智能体定义）遇到不认识的字段报错，事件和协议消息忽略。
//! 可选字段没有值就不写，`null` 不收。

// 复制过去的模块不一定用到全部类型；约束函数直接传给 some、each，参数要和字段的类型相同
#![allow(dead_code, clippy::ptr_arg, clippy::large_enum_variant)]

use std::collections::{BTreeMap, BTreeSet};

use serde::de::{DeserializeOwned, Error as _};
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::{Map, Value};

/// 契约里整数的绝对值上限，2^53−1。
pub const MAX_INTEGER: i64 = (1 << 53) - 1;

/// 不合规时说明是哪个字段、为什么。
pub type Checked = Result<(), String>;

/// serde 查不到的约束。
pub trait Check {
    fn check(&self) -> Checked;
}

impl<T: Check> Check for Box<T> {
    fn check(&self) -> Checked {
        (**self).check()
    }
}

/// 读一份 JSON，字段、类型和约束有一处不合规就报错。
pub fn read<T: DeserializeOwned + Serialize + Check>(text: &str) -> Result<T, String> {
    let value: T = serde_json::from_str(text).map_err(|error| error.to_string())?;
    let source = serde_json::from_str(text).map_err(|error| error.to_string())?;
    checked(&source, value)
}

fn checked<T: Serialize + Check>(source: &Value, value: T) -> Result<T, String> {
    let written = serde_json::to_value(&value).map_err(|error| error.to_string())?;
    same_shape(source, &written)?;
    value.check()?;
    Ok(value)
}

/// serde 会把数组按字段的先后读成结构体，契约不收：读成对象的地方，原文也要是对象。
fn same_shape(source: &Value, written: &Value) -> Checked {
    match (source, written) {
        (Value::Object(source), Value::Object(written)) => {
            written
                .iter()
                .try_for_each(|(key, value)| match source.get(key) {
                    Some(item) => at(key, same_shape(item, value)),
                    None => Ok(()),
                })
        }
        (_, Value::Object(_)) => Err("要是对象".into()),
        (Value::Array(source), Value::Array(written)) => {
            let mut pairs = source.iter().zip(written);
            pairs.try_for_each(|(item, value)| same_shape(item, value))
        }
        _ => Ok(()),
    }
}

/// 先查一遍再写成 JSON。
///
/// 自由值里的无穷大和非数查不出来：`json!(f64::NAN)`、`Value::from(f64::NAN)` 当场就变成了
/// `null`。放进自由值的浮点数由造值的一方用 [`serde_json::Number::from_f64`] 查。
pub fn write<T: Serialize + Check>(value: &T) -> Result<String, String> {
    value.check()?;
    serde_json::to_string(value).map_err(|error| error.to_string())
}

// ---- 约束的写法 ----

/// 给一个类型逐个字段写上要查的约束，如 `checks!(Position { x: integer, y: integer })`。
/// 最后可以跟一个函数，查几个字段之间的关系。
macro_rules! checks {
    ($type:ty { $($field:ident : $rule:expr),* $(,)? } $(, $whole:expr)?) => {
        impl Check for $type {
            fn check(&self) -> Checked {
                $(at(stringify!($field), ($rule)(&self.$field))?;)*
                $(($whole)(self)?;)?
                Ok(())
            }
        }
    };
}

fn at(place: &str, result: Checked) -> Checked {
    result.map_err(|reason| format!("{}：{reason}", place.trim_start_matches("r#")))
}

fn ensure(ok: bool, reason: impl FnOnce() -> String) -> Checked {
    if ok { Ok(()) } else { Err(reason()) }
}

fn nested<T: Check>(value: &T) -> Checked {
    value.check()
}

/// 可选字段：写了才查。
fn some<T>(rule: impl Fn(&T) -> Checked) -> impl Fn(&Option<T>) -> Checked {
    move |value| value.as_ref().map_or(Ok(()), &rule)
}

fn each<T>(rule: impl Fn(&T) -> Checked) -> impl Fn(&Vec<T>) -> Checked {
    move |items| {
        items
            .iter()
            .enumerate()
            .try_for_each(|(index, item)| at(&index.to_string(), rule(item)))
    }
}

fn keys<T>(rule: impl Fn(&String) -> Checked) -> impl Fn(&BTreeMap<String, T>) -> Checked {
    move |map| map.keys().try_for_each(&rule)
}

fn values<T>(rule: impl Fn(&T) -> Checked) -> impl Fn(&BTreeMap<String, T>) -> Checked {
    move |map| map.iter().try_for_each(|(key, value)| at(key, rule(value)))
}

fn both<T>(
    first: impl Fn(&T) -> Checked,
    second: impl Fn(&T) -> Checked,
) -> impl Fn(&T) -> Checked {
    move |value| first(value).and_then(|()| second(value))
}

fn items<T>(low: usize, high: usize) -> impl Fn(&Vec<T>) -> Checked {
    move |items| {
        ensure((low..=high).contains(&items.len()), || {
            format!("要 {low}～{high} 项，现在是 {} 项", items.len())
        })
    }
}

fn unique<T: Ord>(items: &Vec<T>) -> Checked {
    let distinct: BTreeSet<_> = items.iter().collect();
    ensure(distinct.len() == items.len(), || "有重复的项".into())
}

fn integer(value: &i64) -> Checked {
    ensure((-MAX_INTEGER..=MAX_INTEGER).contains(value), || {
        format!("{value} 超出了整数的范围")
    })
}

fn range(low: u64, high: u64) -> impl Fn(&u64) -> Checked {
    move |value| {
        ensure((low..=high).contains(value), || {
            format!("{value} 不在 {low}～{high} 之内")
        })
    }
}

fn count(value: &u64) -> Checked {
    range(0, MAX_INTEGER as u64)(value)
}

/// 从 1 起的整数：版本号、第几次尝试、第几代。
fn version(value: &u64) -> Checked {
    range(1, MAX_INTEGER as u64)(value)
}

/// 字符串的长度按码点算。
fn chars(low: usize, high: usize) -> impl Fn(&String) -> Checked {
    move |text| {
        let length = text.chars().count();
        ensure((low..=high).contains(&length), || {
            format!("{length} 个字符，要 {low}～{high} 个")
        })
    }
}

fn non_empty(text: &String) -> Checked {
    ensure(!text.is_empty(), || "不能是空的".into())
}

fn title(text: &String) -> Checked {
    chars(1, 80)(text)
}

fn description(text: &String) -> Checked {
    chars(0, 2000)(text)
}

fn node_title(text: &String) -> Checked {
    chars(0, 80)(text)
}

/// 只在成立时才写的标记，不会写成 false。
fn yes(value: &bool) -> Checked {
    ensure(*value, || "只能是 true，不成立就不写".into())
}

/// 资产正文里的任意 JSON：数字只能是整数。
fn literal(value: &Value) -> Checked {
    match value {
        Value::Number(number) => match number.as_i64() {
            Some(number) => integer(&number),
            None => Err(format!("{number} 不是范围内的整数")),
        },
        Value::Array(items) => items.iter().try_for_each(literal),
        Value::Object(map) => map.values().try_for_each(literal),
        _ => Ok(()),
    }
}

fn unchecked<T>(_: &T) -> Checked {
    Ok(())
}

/// 可选字段写了就要有值：serde 默认把 null 当成没写。
fn present<'de, T, D>(deserializer: D) -> Result<Option<T>, D::Error>
where
    T: Deserialize<'de>,
    D: Deserializer<'de>,
{
    T::deserialize(deserializer).map(Some)
}

// ---- 名字和编号的格式，和 schemas/common.schema.json 里的相同 ----

/// 格式的名字 → 判断一段文字合不合规。
macro_rules! formats {
    ($($name:ident $schema:literal => $matches:expr;)*) => {
        $(fn $name(text: &String) -> Checked {
            let matches: fn(&str) -> bool = $matches;
            ensure(matches(text), || format!("{text:?} 的格式不对"))
        })*

        /// 按 Schema 里的名字判断，没有这个名字时是 None。
        pub fn matches_format(schema: &str, text: &str) -> Option<bool> {
            let matches: fn(&str) -> bool = match schema {
                $($schema => $matches,)*
                _ => return None,
            };
            Some(matches(text))
        }
    };
}

formats! {
    timestamp "Timestamp" => is_timestamp;
    hash "Hash" => |text| text.strip_prefix("sha256:").is_some_and(|digest| is_hex(digest, 64));
    blob "BlobRef" => |text| text.strip_prefix("blob:sha256:").is_some_and(|digest| is_hex(digest, 64));
    run_id "RunId" => |text| is_id(text, "run_", 124);
    task_id "TaskId" => |text| is_id(text, "task_", 123);
    executor_id "ExecutorId" => |text| is_id(text, "exe_", 60);
    timer_id "TimerId" => |text| is_id(text, "tmr_", 124);
    asset_name "AssetName" => |text| is_name(text, 63, b"-");
    plugin_name "PluginName" => |text| is_name(text, 32, b"-");
    semver "SemVer" => is_semver;
    idempotency_key "IdempotencyKey" => |text| {
        text.split_once(':').is_some_and(|(run, node)| is_id(run, "run_", 124) && is_node_path(node))
    };
    node_id "NodeId" => |text| is_name(text, 32, b"_");
    node_type "NodeType" => |text| {
        text.split_once('/').is_some_and(|(space, name)| is_name(space, 32, b"-") && is_name(name, 32, b"_"))
    };
    node_path "NodePath" => is_node_path;
    field_name "FieldName" => |text| {
        text.starts_with(|c: char| c.is_ascii_lowercase()) && text.len() <= 32 && is_word(text)
    };
    tool_name "ToolName" => is_tool_name;
    task_kind "TaskKind" => |text| {
        text.split_once('/').is_some_and(|(first, rest)| is_name(first, 32, b"-") && rest.split('/').all(is_tool_part))
    };
    tool_selector "ToolSelector" => is_tool_selector;
    ref_path "RefPath" => is_ref_path;
    args_path "ArgsPath" => is_args_path;
}

fn is_hex(text: &str, length: usize) -> bool {
    text.len() == length && text.bytes().all(|c| matches!(c, b'0'..=b'9' | b'a'..=b'f'))
}

fn is_id(text: &str, prefix: &str, max: usize) -> bool {
    text.strip_prefix(prefix).is_some_and(|rest| {
        (1..=max).contains(&rest.len())
            && rest
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || b"_-".contains(&c))
    })
}

/// 小写字母开头，后面是小写字母、数字和 extra 里的字符，一共不超过 max 个。
fn is_name(text: &str, max: usize, extra: &[u8]) -> bool {
    let rest = |c: u8| c.is_ascii_lowercase() || c.is_ascii_digit() || extra.contains(&c);
    text.starts_with(|c: char| c.is_ascii_lowercase())
        && text.len() <= max
        && text.bytes().all(rest)
}

/// 字母或下划线开头，后面是字母、数字、下划线。
fn is_word(text: &str) -> bool {
    text.starts_with(|c: char| c.is_ascii_alphabetic() || c == '_')
        && text.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_')
}

/// 0，或不以 0 开头的十进制数。
fn is_index(text: &str) -> bool {
    !text.is_empty()
        && text.bytes().all(|c| c.is_ascii_digit())
        && (text == "0" || !text.starts_with('0'))
}

fn is_semver(text: &str) -> bool {
    text.split('.').count() == 3 && text.split('.').all(is_index)
}

fn is_node_path(text: &str) -> bool {
    text.split('/')
        .all(|segment| match segment.split_once('[') {
            None => is_name(segment, 32, b"_"),
            Some((id, index)) => {
                is_name(id, 32, b"_") && index.strip_suffix(']').is_some_and(is_index)
            }
        })
}

fn is_tool_part(text: &str) -> bool {
    (1..=64).contains(&text.len())
        && text
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"_.-".contains(&c))
}

fn is_tool_name(text: &str) -> bool {
    match text.split('/').collect::<Vec<_>>()[..] {
        ["builtin" | "local", name] => is_name(name, 32, b"_"),
        ["wasm", plugin, name] => is_name(plugin, 32, b"-") && is_name(name, 32, b"_"),
        ["mcp", server, name] => is_name(server, 32, b"-") && is_tool_part(name),
        _ => false,
    }
}

fn is_tool_selector(text: &str) -> bool {
    match text.split('/').collect::<Vec<_>>()[..] {
        [first, ref middle @ .., last] => {
            is_name(first, 32, b"-")
                && middle.iter().all(|part| is_tool_part(part))
                && (last == "*" || is_tool_part(last))
        }
        _ => false,
    }
}

fn is_ref_path(text: &str) -> bool {
    let mut fields = text.split('.');
    let source = match fields.next() {
        Some("inputs" | "item" | "index") => true,
        Some("nodes") => {
            fields.next().is_some_and(|id| is_name(id, 32, b"_"))
                && matches!(fields.next(), Some("output" | "error"))
        }
        Some("vars") => fields.next().is_some_and(is_word),
        _ => false,
    };
    source && fields.all(is_field)
}

fn is_args_path(text: &str) -> bool {
    let mut fields = text.split('.');
    fields.next() == Some("args") && fields.all(is_field)
}

fn is_field(text: &str) -> bool {
    is_word(text) || is_index(text)
}

/// UTC 时间，固定三位毫秒，以 Z 结尾，日期要存在。
fn is_timestamp(text: &str) -> bool {
    let shape = b"0000-00-00T00:00:00.000Z";
    let same = text.len() == shape.len()
        && text.bytes().zip(shape).all(|(c, want)| {
            if *want == b'0' {
                c.is_ascii_digit()
            } else {
                c == *want
            }
        });
    if !same {
        return false;
    }
    let number = |from: usize, to: usize| text[from..to].parse::<u32>().unwrap_or(u32::MAX);
    let (year, month, day) = (number(0, 4), number(5, 7), number(8, 10));
    let leap = year.is_multiple_of(4) && (!year.is_multiple_of(100) || year.is_multiple_of(400));
    let days = match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 if leap => 29,
        2 => 28,
        _ => 0,
    };
    (1..=days).contains(&day) && number(11, 13) < 24 && number(14, 16) < 60 && number(17, 19) < 60
}

/// 调用编号、消息编号：前缀后面的长度不限。
fn prefixed(prefix: &'static str) -> impl Fn(&String) -> Checked {
    move |text| {
        ensure(is_id(text, prefix, usize::MAX), || {
            format!("{text:?} 的格式不对")
        })
    }
}

fn traceparent(text: &String) -> Checked {
    let parts: Vec<_> = text.split('-').collect();
    let ok = parts.len() == 4
        && parts
            .iter()
            .zip([2, 32, 16, 2])
            .all(|(part, length)| is_hex(part, length));
    ensure(ok, || format!("{text:?} 的格式不对"))
}

/// 小写字母加下划线，以字母开头。
fn word(text: &String) -> Checked {
    let ok = text.starts_with(|c: char| c.is_ascii_lowercase())
        && text.bytes().all(|c| c.is_ascii_lowercase() || c == b'_');
    ensure(ok, || format!("{text:?} 的格式不对"))
}

// ---- 类型描述、绑定、条件 ----

/// 契约自己的类型描述，不是 JSON Schema。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TypeDesc {
    #[serde(rename = "type")]
    pub kind: TypeKind,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub properties: Option<BTreeMap<String, TypeDesc>>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub required: Option<Vec<String>>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub items: Option<Box<TypeDesc>>,
    #[serde(
        rename = "enum",
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub choices: Option<Vec<Value>>,
    /// 写了 null 是 `Some(Value::Null)`
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub default: Option<Value>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub minimum: Option<i64>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub maximum: Option<i64>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub min_length: Option<u64>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub max_length: Option<u64>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub title: Option<String>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub description: Option<String>,
}

checks!(TypeDesc {
    properties: some(values(nested)),
    required: some(unique),
    items: some(nested),
    choices: some(both(items(1, usize::MAX), each(literal))),
    default: some(literal),
    minimum: some(integer),
    maximum: some(integer),
    min_length: some(count),
    max_length: some(count),
});

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TypeKind {
    String,
    Integer,
    Boolean,
    Object,
    Array,
    Any,
}

impl TypeDesc {
    /// 只写了种类的类型描述。
    pub fn new(kind: TypeKind) -> Self {
        TypeDesc {
            kind,
            properties: None,
            required: None,
            items: None,
            choices: None,
            default: None,
            minimum: None,
            maximum: None,
            min_length: None,
            max_length: None,
            title: None,
            description: None,
        }
    }

    /// 事件里带的类型描述和资产里的不同，要忽略不认识的字段：先去掉它们再读。
    fn from_message<'de, D: Deserializer<'de>>(deserializer: D) -> Result<Option<Self>, D::Error> {
        fn prune(value: &mut Value) {
            const FIELDS: [&str; 12] = [
                "type",
                "properties",
                "required",
                "items",
                "enum",
                "default",
                "minimum",
                "maximum",
                "minLength",
                "maxLength",
                "title",
                "description",
            ];
            let Value::Object(map) = value else { return };
            map.retain(|key, _| FIELDS.contains(&key.as_str()));
            if let Some(Value::Object(properties)) = map.get_mut("properties") {
                properties.values_mut().for_each(prune);
            }
            if let Some(items) = map.get_mut("items") {
                prune(items);
            }
        }
        let mut value = Value::deserialize(deserializer)?;
        prune(&mut value);
        serde_json::from_value(value)
            .map(Some)
            .map_err(D::Error::custom)
    }
}

/// 顶层必须是 object 的类型描述。
fn object(descriptor: &TypeDesc) -> Checked {
    ensure(descriptor.kind == TypeKind::Object, || {
        "顶层要是 object".into()
    })?;
    descriptor.check()
}

/// 字面值、引用、模板三种之一。能引用哪些来源要看用在哪里，由外面的类型查。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(try_from = "RawBinding", into = "RawBinding")]
pub enum Binding {
    Value(Value),
    Ref {
        path: String,
        default: Option<Value>,
    },
    Template(String),
}

#[derive(Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct RawBinding {
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    value: Option<Value>,
    #[serde(
        rename = "ref",
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    path: Option<String>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    default: Option<Value>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    template: Option<String>,
}

impl TryFrom<RawBinding> for Binding {
    type Error = String;

    fn try_from(raw: RawBinding) -> Result<Self, String> {
        match (raw.value, raw.path, raw.template, raw.default) {
            (Some(value), None, None, None) => Ok(Binding::Value(value)),
            (None, Some(path), None, default) => Ok(Binding::Ref { path, default }),
            (None, None, Some(template), None) => Ok(Binding::Template(template)),
            (_, _, _, Some(_)) => Err("default 只能和 ref 一起写".into()),
            _ => Err("value、ref、template 要恰好写一个".into()),
        }
    }
}

impl From<Binding> for RawBinding {
    fn from(binding: Binding) -> Self {
        match binding {
            Binding::Value(value) => RawBinding {
                value: Some(value),
                ..Default::default()
            },
            Binding::Ref { path, default } => RawBinding {
                path: Some(path),
                default,
                ..Default::default()
            },
            Binding::Template(template) => RawBinding {
                template: Some(template),
                ..Default::default()
            },
        }
    }
}

impl Check for Binding {
    fn check(&self) -> Checked {
        self.check_refs(is_ref_path)
    }
}

impl Binding {
    fn check_refs(&self, allowed: fn(&str) -> bool) -> Checked {
        match self {
            Binding::Value(value) => literal(value),
            Binding::Ref { path, default } => {
                ensure(allowed(path), || format!("引用路径 {path:?} 不合规"))?;
                at("default", some(literal)(default))
            }
            Binding::Template(template) => {
                // 从 {{ 到它后面最近的 }} 是一处占位，去掉两端的空格后要是一条引用路径
                let mut rest = template.as_str();
                while let Some((_, tail)) = rest.split_once("{{") {
                    let (path, after) = tail.split_once("}}").ok_or("模板里的 {{ 后面没有 }}")?;
                    ensure(allowed(path.trim_matches(' ')), || {
                        format!("模板里的 {{{{{path}}}}} 不是引用路径")
                    })?;
                    rest = after;
                }
                Ok(())
            }
        }
    }
}

/// 名字 → 绑定。节点的输入名由节点类型决定，流程和容器的输出名另有格式。
pub type Bindings = BTreeMap<String, Binding>;

fn outputs(bindings: &Bindings) -> Checked {
    both(keys(field_name), values(nested))(bindings)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Op {
    Eq,
    Ne,
    Gt,
    Ge,
    Lt,
    Le,
    Contains,
    StartsWith,
    In,
    Exists,
    Empty,
}

impl Op {
    /// 只看左边取不取得到，没有右边。
    pub fn is_probe(self) -> bool {
        matches!(self, Op::Exists | Op::Empty)
    }
}

/// 分支和循环的条件引用的来源和绑定相同，守卫规则的只有 args，两种不能混着写。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(try_from = "RawCondition", into = "RawCondition")]
pub enum Condition {
    /// `op` 是 `Exists`、`Empty` 时左边是不带 default 的引用，没有右边
    Compare {
        left: Binding,
        op: Op,
        right: Option<Binding>,
    },
    All(Vec<Condition>),
    Any(Vec<Condition>),
    Not(Box<Condition>),
}

/// 最外面是第 1 层，all、any、not 里的条件各深一层。
const MAX_CONDITION_DEPTH: usize = 8;

#[derive(Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct RawCondition {
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    left: Option<Binding>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    op: Option<Op>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    right: Option<Binding>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    all: Option<Vec<Condition>>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    any: Option<Vec<Condition>>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    not: Option<Box<Condition>>,
}

impl TryFrom<RawCondition> for Condition {
    type Error = String;

    fn try_from(raw: RawCondition) -> Result<Self, String> {
        match (raw.left, raw.op, raw.right, raw.all, raw.any, raw.not) {
            (Some(left), Some(op), right, None, None, None) => {
                Ok(Condition::Compare { left, op, right })
            }
            (None, None, None, Some(all), None, None) => Ok(Condition::All(all)),
            (None, None, None, None, Some(any), None) => Ok(Condition::Any(any)),
            (None, None, None, None, None, Some(not)) => Ok(Condition::Not(not)),
            _ => Err("条件要恰好是比较（写了 left 和 op）、all、any、not 里的一种".into()),
        }
    }
}

impl From<Condition> for RawCondition {
    fn from(condition: Condition) -> Self {
        let empty = RawCondition::default();
        match condition {
            Condition::Compare { left, op, right } => RawCondition {
                left: Some(left),
                op: Some(op),
                right,
                ..empty
            },
            Condition::All(all) => RawCondition {
                all: Some(all),
                ..empty
            },
            Condition::Any(any) => RawCondition {
                any: Some(any),
                ..empty
            },
            Condition::Not(not) => RawCondition {
                not: Some(not),
                ..empty
            },
        }
    }
}

impl Check for Condition {
    fn check(&self) -> Checked {
        self.check_refs(is_args_path, 1)
            .or_else(|_| self.check_refs(is_ref_path, 1))
    }
}

impl Condition {
    fn check_refs(&self, allowed: fn(&str) -> bool, depth: usize) -> Checked {
        ensure(depth <= MAX_CONDITION_DEPTH, || {
            format!("条件最多套 {MAX_CONDITION_DEPTH} 层")
        })?;
        let inner = match self {
            Condition::Compare { left, op, right } => {
                if op.is_probe() {
                    let probe =
                        matches!(left, Binding::Ref { default: None, .. }) && right.is_none();
                    ensure(probe, || {
                        "exists、empty 的左边要是不带 default 的引用，不写 right".into()
                    })?;
                } else {
                    ensure(right.is_some(), || "缺少 right".into())?;
                }
                at("left", left.check_refs(allowed))?;
                return at(
                    "right",
                    some(|right: &Binding| right.check_refs(allowed))(right),
                );
            }
            Condition::All(inner) | Condition::Any(inner) => {
                items(1, 16)(inner)?;
                inner.as_slice()
            }
            Condition::Not(inner) => std::slice::from_ref(&**inner),
        };
        inner
            .iter()
            .try_for_each(|condition| condition.check_refs(allowed, depth + 1))
    }
}

/// 守卫规则的条件：引用的来源只有 args。
fn guard_condition(condition: &Condition) -> Checked {
    condition.check_refs(is_args_path, 1)
}

// ---- 工作流定义 ----

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Definition {
    pub schema_version: u64,
    pub name: String,
    pub title: String,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub description: Option<String>,
    pub inputs: TypeDesc,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub outputs: Option<Bindings>,
    pub nodes: Vec<Node>,
    pub edges: Vec<Edge>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub layout: Option<Layout>,
}

const MAX_LAYER_NODES: usize = 500;
/// 连同容器内部的节点数。
const MAX_TOTAL_NODES: usize = 2000;

checks!(
    Definition {
        schema_version: range(1, 1),
        name: asset_name,
        title: title,
        description: some(description),
        inputs: object,
        outputs: some(outputs),
        nodes: both(items(1, MAX_LAYER_NODES), each(nested)),
        edges: each(nested),
        layout: some(nested),
    },
    |definition: &Definition| total_nodes(definition.nodes.iter().map(Node::count).sum())
);

fn total_nodes(total: usize) -> Checked {
    ensure(total <= MAX_TOTAL_NODES, || {
        format!("连同容器内部一共 {total} 个节点，最多 {MAX_TOTAL_NODES} 个")
    })
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Node {
    pub id: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub type_version: u64,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub title: Option<String>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub params: Option<Params>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub inputs: Option<Bindings>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub policy: Option<Policy>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub body: Option<Body>,
}

/// 参数名 → 值。填什么由节点类型决定。
pub type Params = BTreeMap<String, Value>;

checks!(Node {
    id: node_id,
    kind: node_type,
    type_version: version,
    title: some(node_title),
    params: some(values(literal)),
    inputs: some(values(nested)),
    policy: some(nested),
    body: some(nested),
});

impl Node {
    fn count(&self) -> usize {
        1 + self
            .body
            .iter()
            .flat_map(|body| &body.nodes)
            .map(Node::count)
            .sum::<usize>()
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Body {
    pub nodes: Vec<Node>,
    pub edges: Vec<Edge>,
    /// 每一轮结束时求值
    pub output: Bindings,
}

checks!(Body {
    nodes: both(items(1, MAX_LAYER_NODES), each(nested)),
    edges: each(nested),
    output: outputs,
});

/// 定义里写的策略，没写的字段用默认值；计划里填好默认值的是 [`PlanPolicy`]。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Policy {
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub timeout_ms: Option<u64>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub retry: Option<RetryChoice>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub on_error: Option<OnError>,
}

checks!(Policy {
    timeout_ms: some(timeout_ms),
    retry: some(nested)
});

fn timeout_ms(value: &u64) -> Checked {
    range(100, 86_400_000)(value)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum OnError {
    Fail,
    Route,
}

/// 定义里写的重试策略，四个字段都可以不写。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RetryChoice {
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub max: Option<u64>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub backoff_ms: Option<u64>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub factor: Option<u64>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub max_backoff_ms: Option<u64>,
}

impl RetryChoice {
    /// 没写的字段填上默认值。
    pub fn filled(&self) -> Retry {
        Retry {
            max: self.max.unwrap_or(0),
            backoff_ms: self.backoff_ms.unwrap_or(500),
            factor: self.factor.unwrap_or(2),
            max_backoff_ms: self.max_backoff_ms.unwrap_or(60_000),
        }
    }
}

impl Check for RetryChoice {
    fn check(&self) -> Checked {
        self.filled().check()
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Retry {
    /// 首次执行之外最多再试几次
    pub max: u64,
    pub backoff_ms: u64,
    pub factor: u64,
    pub max_backoff_ms: u64,
}

checks!(
    Retry {
        max: range(0, 10),
        backoff_ms: range(0, 600_000),
        factor: range(1, 4),
        max_backoff_ms: count,
    },
    |retry: &Retry| ensure(retry.max_backoff_ms >= retry.backoff_ms, || {
        format!(
            "maxBackoffMs（{}）不能小于 backoffMs（{}）",
            retry.max_backoff_ms, retry.backoff_ms
        )
    })
);

/// 只表示先后，不带数据。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Edge {
    pub from: String,
    /// 不写是 ok
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub port: Option<String>,
    pub to: String,
}

checks!(Edge {
    from: node_id,
    port: some(node_id),
    to: node_id
});

/// 画布上的位置，不影响执行。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Layout {
    pub nodes: BTreeMap<String, Position>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub viewport: Option<Viewport>,
}

checks!(Layout {
    nodes: both(keys(node_path), values(nested)),
    viewport: some(nested)
});

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Position {
    pub x: i64,
    pub y: i64,
}

checks!(Position {
    x: integer,
    y: integer
});

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Viewport {
    pub x: i64,
    pub y: i64,
    /// 百分数
    pub zoom: i64,
}

checks!(Viewport {
    x: integer,
    y: integer,
    zoom: integer
});

// ---- 执行计划 ----

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Plan {
    pub plan_version: u64,
    pub definition: PlanDefinition,
    pub inputs: TypeDesc,
    /// 先按层级升序，同一层级内再按 id 升序
    pub nodes: Vec<PlanNode>,
    /// 没有入边的节点，按 id 升序
    pub entry: Vec<String>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub outputs: Option<Bindings>,
    /// 由工作台 API 填，编译器不填
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub hash: Option<String>,
}

checks!(
    Plan {
        plan_version: range(1, 1),
        definition: nested,
        inputs: object,
        nodes: both(items(1, MAX_LAYER_NODES), each(nested)),
        entry: both(items(1, usize::MAX), node_ids),
        outputs: some(outputs),
        hash: some(hash),
    },
    |plan: &Plan| total_nodes(plan.nodes.iter().map(PlanNode::count).sum())
);

fn node_ids(ids: &Vec<String>) -> Checked {
    both(unique, each(node_id))(ids)
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PlanDefinition {
    pub name: String,
    pub hash: String,
}

checks!(PlanDefinition {
    name: asset_name,
    hash: hash
});

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PlanNode {
    pub id: String,
    #[serde(rename = "type")]
    pub node_type: String,
    pub type_version: u64,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub title: Option<String>,
    pub params: Params,
    pub inputs: Bindings,
    pub policy: PlanPolicy,
    /// 任务的路由字段，要交给执行器的节点才有
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub kind: Option<String>,
    /// 按 from、port 升序
    #[serde(rename = "in")]
    pub inbound: Vec<InEdge>,
    /// 出口 → 后继节点 id，没有连线的出口是空数组
    pub out: BTreeMap<String, Vec<String>>,
    /// 引用到的、同一层的节点 id，升序
    pub refs: Vec<String>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub body: Option<PlanBody>,
}

checks!(
    PlanNode {
        id: node_id,
        node_type: node_type,
        type_version: version,
        title: some(node_title),
        params: values(literal),
        inputs: values(nested),
        policy: nested,
        kind: some(task_kind),
        inbound: both(unique, each(nested)),
        out: both(keys(node_id), values(node_ids)),
        refs: node_ids,
        body: some(nested),
    },
    |node: &PlanNode| ensure(!node.out.is_empty(), || "out 里至少有一个出口".into())
);

impl PlanNode {
    fn count(&self) -> usize {
        1 + self
            .body
            .iter()
            .flat_map(|body| &body.nodes)
            .map(PlanNode::count)
            .sum::<usize>()
    }
}

/// 默认值全部填好，对这种节点不适用的字段没有。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PlanPolicy {
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub timeout_ms: Option<u64>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub retry: Option<Retry>,
    pub on_error: OnError,
}

checks!(PlanPolicy {
    timeout_ms: some(timeout_ms),
    retry: some(nested)
});

#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct InEdge {
    pub from: String,
    pub port: String,
}

checks!(InEdge {
    from: node_id,
    port: node_id
});

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PlanBody {
    pub nodes: Vec<PlanNode>,
    pub entry: Vec<String>,
    pub output: Bindings,
}

checks!(PlanBody {
    nodes: both(items(1, MAX_LAYER_NODES), each(nested)),
    entry: both(items(1, usize::MAX), node_ids),
    output: outputs,
});

// ---- 编译接口和诊断 ----

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CompileRequest {
    pub definition: Definition,
    /// 原样写进计划，编译器不重算
    pub definition_hash: String,
    pub catalog: Catalog,
}

checks!(CompileRequest {
    definition: nested,
    definition_hash: hash,
    catalog: nested
});

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum CompileResponse {
    Success(CompileSuccess),
    Failure(CompileFailure),
}

impl Check for CompileResponse {
    fn check(&self) -> Checked {
        match self {
            CompileResponse::Success(success) => success.check(),
            CompileResponse::Failure(failure) => failure.check(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CompileSuccess {
    /// 总是 true
    pub ok: bool,
    /// 没有 hash
    pub plan: Plan,
    /// 流程每个输出的类型
    pub outputs_type: TypeDesc,
    /// 只有警告
    pub diagnostics: Vec<Diagnostic>,
}

checks!(
    CompileSuccess {
        ok: yes,
        plan: nested,
        outputs_type: nested,
        diagnostics: each(nested)
    },
    |success: &CompileSuccess| {
        ensure(success.plan.hash.is_none(), || {
            "plan：编译器不填 hash".into()
        })?;
        let warnings = success
            .diagnostics
            .iter()
            .all(|item| item.severity == Severity::Warning);
        ensure(warnings, || "diagnostics：编译成功时只能有警告".into())
    }
);

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CompileFailure {
    /// 总是 false
    pub ok: bool,
    /// 至少一条 error，可以带警告
    pub diagnostics: Vec<Diagnostic>,
}

checks!(
    CompileFailure {
        diagnostics: each(nested)
    },
    |failure: &CompileFailure| {
        ensure(!failure.ok, || "ok 是 true 时要有 plan".into())?;
        let errors = failure
            .diagnostics
            .iter()
            .any(|item| item.severity == Severity::Error);
        ensure(errors, || "diagnostics：至少要有一条 error".into())
    }
);

/// 编译时能用到的东西：节点类型、工具、别的流程和智能体。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Catalog {
    pub node_types: Vec<NodeTypeEntry>,
    pub tools: Vec<ToolEntry>,
    pub workflows: Vec<WorkflowEntry>,
    pub agents: Vec<AgentEntry>,
}

checks!(Catalog {
    node_types: each(nested),
    tools: each(nested),
    workflows: each(nested),
    agents: each(nested),
});

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NodeTypeEntry {
    #[serde(rename = "type")]
    pub kind: String,
    pub type_version: u64,
    pub title: String,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub description: Option<String>,
    pub params_schema: TypeDesc,
    /// 参数路径 → 这个位置的结构，类型描述表达不了
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub structured: Option<BTreeMap<String, Structure>>,
    pub inputs: InputsFrom,
    pub output: OutputFrom,
    pub ports: Ports,
    pub body: BodyKind,
    pub run: RunBy,
}

checks!(NodeTypeEntry {
    kind: node_type,
    type_version: version,
    title: title,
    description: some(description),
    params_schema: object,
    structured: some(keys(param_path)),
    inputs: nested,
    output: nested,
    ports: nested,
    run: nested,
});

/// 参数的路径，`[]` 表示数组的每一项，如 until、cases[].when。
fn param_path(text: &String) -> Checked {
    let ok = text
        .split('.')
        .all(|part| is_word(part.strip_suffix("[]").unwrap_or(part)));
    ensure(ok, || format!("{text:?} 的格式不对"))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Structure {
    Condition,
    Bindings,
    #[serde(rename = "typedesc")]
    TypeDesc,
}

/// 输入的名字从哪来。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "from", rename_all = "lowercase", deny_unknown_fields)]
pub enum InputsFrom {
    None {},
    Schema {
        schema: TypeDesc,
    },
    /// 名字随便起，至少 min 个
    Any {
        min: u64,
    },
    /// 照工具的声明；没写 tool 时取 params.tool
    Tool {
        #[serde(
            default,
            deserialize_with = "present",
            skip_serializing_if = "Option::is_none"
        )]
        tool: Option<String>,
    },
    /// 照被调用的流程的声明
    Workflow {},
}

impl Check for InputsFrom {
    fn check(&self) -> Checked {
        match self {
            InputsFrom::Schema { schema } => object(schema),
            InputsFrom::Any { min } => count(min),
            InputsFrom::Tool { tool } => some(tool_name)(tool),
            InputsFrom::None {} | InputsFrom::Workflow {} => Ok(()),
        }
    }
}

/// 产出的类型从哪来。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "from", rename_all = "lowercase", deny_unknown_fields)]
pub enum OutputFrom {
    Schema {
        schema: TypeDesc,
    },
    /// 和输入相同
    Inputs {},
    Tool {
        #[serde(
            default,
            deserialize_with = "present",
            skip_serializing_if = "Option::is_none"
        )]
        tool: Option<String>,
    },
    Workflow {},
}

impl Check for OutputFrom {
    fn check(&self) -> Checked {
        match self {
            OutputFrom::Schema { schema } => object(schema),
            OutputFrom::Tool { tool } => some(tool_name)(tool),
            OutputFrom::Inputs {} | OutputFrom::Workflow {} => Ok(()),
        }
    }
}

/// 成功出口：each 指的那个数组参数里各项的 id 在前，fixed 在后。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Ports {
    pub fixed: Vec<String>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub each: Option<String>,
}

checks!(Ports {
    fixed: node_ids,
    each: some(param_path)
});

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum BodyKind {
    None,
    Foreach,
    Loop,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RunBy {
    pub by: Runner,
    /// 没写时 core/tool 取 params.tool，其余取 type
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub kind: Option<String>,
    /// 默认超时，没有表示不适用
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub timeout_ms: Option<u64>,
    pub retryable: bool,
}

checks!(
    RunBy {
        kind: some(task_kind),
        timeout_ms: some(timeout_ms)
    },
    |run: &RunBy| {
        ensure(run.by == Runner::Executor || run.kind.is_none(), || {
            "引擎自己算的节点没有 kind".into()
        })
    }
);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Runner {
    Engine,
    Executor,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ToolEntry {
    pub name: String,
    pub title: String,
    pub description: String,
    pub input: TypeDesc,
    /// 没声明就是 any
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub output: Option<TypeDesc>,
    pub effects: Effects,
}

checks!(ToolEntry {
    name: tool_name,
    input: nested,
    output: some(nested)
});

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Effects {
    Read,
    Write,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WorkflowEntry {
    pub name: String,
    pub version: u64,
    pub hash: String,
    pub plan_hash: String,
    pub inputs: TypeDesc,
    pub outputs: TypeDesc,
    /// 它直接调用的流程名
    pub calls: Vec<String>,
}

checks!(WorkflowEntry {
    name: asset_name,
    version: version,
    hash: hash,
    plan_hash: hash,
    inputs: object,
    outputs: nested,
    calls: both(unique, each(asset_name)),
});

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AgentEntry {
    pub name: String,
    pub version: u64,
    pub hash: String,
}

checks!(AgentEntry {
    name: asset_name,
    version: version,
    hash: hash
});

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Diagnostic {
    pub code: DiagnosticCode,
    pub severity: Severity,
    pub message: String,
    /// 指向定义里出问题的位置，JSON Pointer
    pub pointer: String,
    /// 节点路径，容器里的不带下标
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub node: Option<String>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub edge: Option<DiagnosticEdge>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub related: Option<Vec<String>>,
    /// 怎样改
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub hint: Option<String>,
}

checks!(
    Diagnostic {
        message: non_empty,
        pointer: json_pointer,
        node: some(node_path),
        edge: some(nested),
        related: some(each(node_path)),
        hint: some(non_empty),
    },
    |diagnostic: &Diagnostic| ensure(diagnostic.severity == diagnostic.code.severity(), || {
        "severity 和 code 对不上".into()
    })
);

fn json_pointer(text: &String) -> Checked {
    let escaped = text
        .split('~')
        .skip(1)
        .all(|part| part.starts_with(['0', '1']));
    ensure(
        text.is_empty() || (text.starts_with('/') && escaped),
        || format!("{text:?} 不是 JSON Pointer"),
    )
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DiagnosticEdge {
    pub from: String,
    pub port: String,
    pub to: String,
}

checks!(DiagnosticEdge {
    from: node_id,
    port: node_id,
    to: node_id
});

/// 有 error 就不产出计划。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Severity {
    Error,
    Warning,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DiagnosticCode {
    // 结构阶段
    InvalidJson,
    SchemaViolation,
    DuplicateNodeId,
    UnknownEdgeEndpoint,
    DuplicateEdge,
    SelfEdge,
    // 图阶段
    Cycle,
    UnknownNodeType,
    UnknownPort,
    MissingBody,
    UnexpectedBody,
    ErrorPortWithoutEdge,
    // 图阶段的警告
    PolicyIgnored,
    ShadowedNode,
    // 参数、引用与类型阶段
    ParamInvalid,
    UnknownInput,
    MissingRequiredInput,
    UnknownTool,
    UnknownAsset,
    SubflowCycle,
    RefUnknownNode,
    RefUnknownField,
    RefNotGuaranteed,
    RefOutOfScope,
    TypeMismatch,
    BadDefault,
}

impl DiagnosticCode {
    pub fn severity(self) -> Severity {
        match self {
            DiagnosticCode::PolicyIgnored | DiagnosticCode::ShadowedNode => Severity::Warning,
            _ => Severity::Error,
        }
    }
}

// ---- 插件清单 ----

/// 包里的 plugin.json。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PluginManifest {
    pub manifest_version: u64,
    pub name: String,
    pub version: String,
    pub title: String,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub description: Option<String>,
    pub engine: PluginEngine,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub contributes: Option<PluginContributes>,
    pub permissions: PluginPermissions,
    /// 插件名 → 版本范围：确切的 1.2.0，或 ^1.2.0
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub dependencies: Option<BTreeMap<String, String>>,
}

checks!(PluginManifest {
    manifest_version: range(1, 1),
    name: both(plugin_name, |name: &String| {
        let reserved = ["core", "builtin", "local", "wasm", "mcp"].contains(&name.as_str());
        ensure(!reserved, || format!("插件不能叫 {name}"))
    }),
    version: semver,
    title: title,
    description: some(description),
    engine: nested,
    contributes: some(nested),
    permissions: nested,
    dependencies: some(both(keys(plugin_name), values(version_range))),
});

fn version_range(text: &String) -> Checked {
    ensure(is_semver(text.strip_prefix('^').unwrap_or(text)), || {
        format!("{text:?} 不是版本范围")
    })
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PluginEngine {
    pub abi: u64,
}

checks!(PluginEngine { abi: range(1, 1) });

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PluginContributes {
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub tools: Option<Vec<PluginTool>>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub node_types: Option<Vec<PluginNodeType>>,
    /// 每一项是一个目录
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub skills: Option<Vec<String>>,
    /// 每一项是一个文件
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub rules: Option<Vec<String>>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub mcp_servers: Option<Vec<PluginMcpServer>>,
}

checks!(PluginContributes {
    tools: some(each(nested)),
    node_types: some(each(nested)),
    skills: some(each(package_path)),
    rules: some(each(package_path)),
    mcp_servers: some(each(nested)),
});

/// 包内的相对路径：用单个 / 隔开的几段，每段不是空的、. 和 ..，里面没有反斜杠、冒号、控制字符和行分隔符。
fn package_path(path: &String) -> Checked {
    let banned = |c: char| c.is_ascii_control() || "\\:\u{2028}\u{2029}".contains(c);
    let ok = !path.contains(banned) && path.split('/').all(|part| !matches!(part, "" | "." | ".."));
    ensure(ok, || format!("{path:?} 不是包内的相对路径"))
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PluginTool {
    pub name: String,
    pub title: String,
    pub description: String,
    /// 包内路径
    pub wasm: String,
    pub input: TypeDesc,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub output: Option<TypeDesc>,
    pub effects: Effects,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub limits: Option<PluginLimits>,
}

checks!(PluginTool {
    name: node_id,
    wasm: package_path,
    input: nested,
    output: some(nested),
    limits: some(nested),
});

/// 只能把限制往小里收，没写的用上限。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PluginLimits {
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub fuel: Option<u64>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub timeout_ms: Option<u64>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub memory_mb: Option<u64>,
}

checks!(PluginLimits {
    fuel: some(range(20_000_000, 1_000_000_000)),
    timeout_ms: some(range(100, 5000)),
    memory_mb: some(range(8, 64)),
});

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PluginNodeType {
    pub name: String,
    pub title: String,
    /// contributes.tools 里某个工具的名字
    pub tool: String,
}

checks!(PluginNodeType {
    name: node_id,
    title: title,
    tool: node_id
});

/// transport 是 stdio 时有 command，是 http 时有 url。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PluginMcpServer {
    pub name: String,
    pub transport: Transport,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub command: Option<Vec<String>>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub url: Option<String>,
}

checks!(
    PluginMcpServer {
        name: plugin_name,
        command: some(items(1, usize::MAX)),
        url: some(non_empty),
    },
    |server: &PluginMcpServer| {
        let stdio = server.transport == Transport::Stdio;
        ensure(
            server.command.is_some() == stdio && server.url.is_some() != stdio,
            || "stdio 要写 command、不写 url，http 要写 url、不写 command".into(),
        )
    }
);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Transport {
    Stdio,
    Http,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PluginPermissions {
    /// 主机名
    pub network: Vec<String>,
    pub secrets: Vec<String>,
    pub storage: Storage,
}

checks!(PluginPermissions {
    network: each(non_empty),
    secrets: each(non_empty)
});

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Storage {
    None,
    Kv,
}

// ---- 插件调用 ----

/// 写进插件标准输入的内容。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Invocation {
    pub tool: String,
    pub input: Map<String, Value>,
    pub context: InvocationContext,
}

checks!(Invocation {
    tool: node_id,
    context: nested
});

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct InvocationContext {
    pub call_id: String,
    pub idempotency_key: String,
}

checks!(InvocationContext {
    call_id: non_empty,
    idempotency_key: non_empty
});

/// 插件写到标准输出的内容。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(try_from = "RawResult", into = "RawResult")]
pub enum PluginResult {
    Ok(Map<String, Value>),
    Err(ToolError),
}

impl Check for PluginResult {
    fn check(&self) -> Checked {
        match self {
            PluginResult::Ok(_) => Ok(()),
            PluginResult::Err(error) => at("error", error.check()),
        }
    }
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct RawResult {
    ok: bool,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    output: Option<Map<String, Value>>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    error: Option<ToolError>,
}

impl TryFrom<RawResult> for PluginResult {
    type Error = String;

    fn try_from(raw: RawResult) -> Result<Self, String> {
        match (raw.ok, raw.output, raw.error) {
            (true, Some(output), None) => Ok(PluginResult::Ok(output)),
            (false, None, Some(error)) => Ok(PluginResult::Err(error)),
            _ => Err("ok 为真时写 output，为假时写 error".into()),
        }
    }
}

impl From<PluginResult> for RawResult {
    fn from(result: PluginResult) -> Self {
        match result {
            PluginResult::Ok(output) => RawResult {
                ok: true,
                output: Some(output),
                error: None,
            },
            PluginResult::Err(error) => RawResult {
                ok: false,
                output: None,
                error: Some(error),
            },
        }
    }
}

/// 插件经 mll_host.call 交给宿主的请求。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case", deny_unknown_fields)]
pub enum HostRequest {
    Fetch {
        url: String,
        #[serde(
            default,
            deserialize_with = "present",
            skip_serializing_if = "Option::is_none"
        )]
        method: Option<String>,
        #[serde(
            default,
            deserialize_with = "present",
            skip_serializing_if = "Option::is_none"
        )]
        headers: Option<BTreeMap<String, String>>,
        #[serde(
            default,
            deserialize_with = "present",
            skip_serializing_if = "Option::is_none"
        )]
        body: Option<String>,
        /// 宿主把这个名字的密钥填进指定的请求头，插件看不到它的值
        #[serde(
            default,
            deserialize_with = "present",
            skip_serializing_if = "Option::is_none"
        )]
        secret: Option<SecretHeader>,
    },
    KvGet {
        key: String,
    },
    KvPut {
        key: String,
        /// 对宿主是不透明的文字
        value: String,
    },
}

impl Check for HostRequest {
    fn check(&self) -> Checked {
        match self {
            HostRequest::Fetch {
                url,
                method,
                secret,
                ..
            } => {
                at("url", non_empty(url))?;
                at("method", some(non_empty)(method))?;
                at("secret", some(nested)(secret))
            }
            HostRequest::KvGet { key } | HostRequest::KvPut { key, .. } => {
                at("key", non_empty(key))
            }
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SecretHeader {
    pub name: String,
    pub header: String,
}

checks!(SecretHeader {
    name: non_empty,
    header: non_empty
});

/// 三种请求的响应。插件要忽略不认识的字段。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FetchResponse {
    /// HTTP 状态码
    pub status: i64,
    pub body: String,
}

checks!(FetchResponse { status: integer });

/// found 为真时有 value。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct KvGetResponse {
    pub found: bool,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub value: Option<String>,
}

checks!(KvGetResponse {}, |response: &KvGetResponse| {
    ensure(response.found == response.value.is_some(), || {
        "found 为真时要有 value，为假时不能有".into()
    })
});

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct KvPutResponse {}

checks!(KvPutResponse {});

/// mll_host.call 的返回值。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[repr(u32)]
pub enum HostStatus {
    Ok = 0,
    NotPermitted = 13,
    InvalidRequest = 22,
    QuotaExceeded = 28,
    TimedOut = 110,
}

/// 宿主判定的结局。几种撞在一起时取排在前面的；只有 Timeout 可重试。
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub enum PluginErrorCode {
    #[serde(rename = "plugin_timeout")]
    Timeout,
    #[serde(rename = "plugin_out_of_fuel")]
    OutOfFuel,
    #[serde(rename = "plugin_output_too_large")]
    OutputTooLarge,
    #[serde(rename = "plugin_memory_exceeded")]
    MemoryExceeded,
    #[serde(rename = "plugin_crashed")]
    Crashed,
    #[serde(rename = "plugin_bad_output")]
    BadOutput,
}

// ---- 规则、智能体定义 ----

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Rule {
    /// 说明规则：进上下文给模型看
    Instruction(InstructionRule),
    /// 守卫规则：在工具执行前判定
    Guard(GuardRule),
}

impl Check for Rule {
    fn check(&self) -> Checked {
        match self {
            Rule::Instruction(rule) => rule.check(),
            Rule::Guard(rule) => rule.check(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct InstructionRule {
    pub rule_version: u64,
    pub name: String,
    pub title: String,
    pub scope: Scope,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub locked: Option<bool>,
    pub activation: RuleActivation,
    pub text: String,
    /// 不写是 50
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub priority: Option<u64>,
}

checks!(
    InstructionRule {
        rule_version: range(1, 1),
        name: asset_name,
        title: title,
        activation: nested,
        text: chars(1, 8000),
        priority: some(range(0, 100)),
    },
    |rule: &InstructionRule| lockable(rule.locked, rule.scope)
);

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GuardRule {
    pub rule_version: u64,
    pub name: String,
    pub title: String,
    pub scope: Scope,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub locked: Option<bool>,
    #[serde(rename = "match")]
    pub matches: RuleMatch,
    pub effect: GuardEffect,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub reason: Option<String>,
}

checks!(
    GuardRule {
        rule_version: range(1, 1),
        name: asset_name,
        title: title,
        matches: nested,
    },
    |rule: &GuardRule| lockable(rule.locked, rule.scope)
);

fn lockable(locked: Option<bool>, scope: Scope) -> Checked {
    ensure(locked != Some(true) || scope == Scope::Global, || {
        "只有 global 的规则可以上锁".into()
    })
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Scope {
    Global,
    Workspace,
    Agent,
}

/// 从宽到严排，几条都命中时取最严格的。
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum GuardEffect {
    Allow,
    Confirm,
    Deny,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RuleActivation {
    pub mode: ActivationMode,
    /// mode 是 tool 时才有
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub tools: Option<Vec<String>>,
}

checks!(
    RuleActivation {
        tools: some(tool_selectors)
    },
    |activation: &RuleActivation| {
        ensure(
            (activation.mode == ActivationMode::Tool) == activation.tools.is_some(),
            || "mode 是 tool 时要写 tools，别的时候不能写".into(),
        )
    }
);

fn tool_selectors(tools: &Vec<String>) -> Checked {
    both(items(1, usize::MAX), each(tool_selector))(tools)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ActivationMode {
    Always,
    Tool,
    Manual,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RuleMatch {
    pub tools: Vec<String>,
    /// 引用的来源只有 args
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub when: Option<Condition>,
}

checks!(RuleMatch {
    tools: tool_selectors,
    when: some(guard_condition)
});

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Agent {
    pub agent_version: u64,
    pub name: String,
    pub title: String,
    pub instructions: String,
    /// 模型档位的名字，不写用默认的
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub model: Option<String>,
    pub tools: Vec<String>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub rules: Option<Vec<RuleReference>>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub skills: Option<Vec<SkillReference>>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub limits: Option<AgentLimits>,
}

checks!(Agent {
    agent_version: range(1, 1),
    name: asset_name,
    title: title,
    instructions: chars(1, 20_000),
    model: some(non_empty),
    tools: each(agent_tool),
    rules: some(each(nested)),
    skills: some(each(nested)),
    limits: some(nested),
});

/// 四种工具，加上 workflow/流程名、agent/智能体名。
fn agent_tool(text: &String) -> Checked {
    let asset = text
        .strip_prefix("workflow/")
        .or(text.strip_prefix("agent/"));
    ensure(
        is_tool_name(text) || asset.is_some_and(|name| is_name(name, 63, b"-")),
        || format!("{text:?} 不是工具名"),
    )
}

/// version 不写时，运行开始时定为当时最新的发布版。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RuleReference {
    pub name: String,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub version: Option<u64>,
}

checks!(RuleReference {
    name: asset_name,
    version: some(version)
});

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SkillReference {
    pub name: String,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub version: Option<u64>,
}

checks!(SkillReference {
    name: non_empty,
    version: some(version)
});

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AgentLimits {
    /// 不写是 8
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub max_steps: Option<u64>,
    /// 不写是 24000
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub context_chars: Option<u64>,
}

checks!(AgentLimits {
    max_steps: some(range(1, 8)),
    context_chars: some(range(2000, 200_000)),
});

// ---- 运行事件 ----

/// 事件的信封。data 留着原文，用 [`Event::payload`] 取成对应的类型。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Event {
    pub seq: u64,
    pub run_id: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub at: String,
    pub data: Map<String, Value>,
}

checks!(
    Event {
        seq: version,
        run_id: run_id,
        kind: event_type,
        at: timestamp
    },
    |event: &Event| { event.payload().map(|_| ()) }
);

fn event_type(text: &String) -> Checked {
    let mut parts = text.split('.');
    let lower = |part: &str| !part.is_empty() && part.bytes().all(|c| c.is_ascii_lowercase());
    let rest =
        |part: &str| !part.is_empty() && part.bytes().all(|c| c.is_ascii_lowercase() || c == b'_');
    let ok = text.contains('.') && parts.next().is_some_and(lower) && parts.all(rest);
    ensure(ok, || format!("{text:?} 的格式不对"))
}

/// 认识的事件类型和它的载荷；不在里面的类型照样收下。
macro_rules! events {
    ($($name:literal => $type:ident,)*) => {
        pub const EVENT_TYPES: &[&str] = &[$($name),*];

        #[derive(Debug, Clone, PartialEq, Serialize)]
        #[serde(untagged)]
        pub enum EventData {
            $($type($type),)*
        }

        impl Event {
            /// 这条事件的载荷，不认识的事件类型是 None。
            pub fn payload(&self) -> Result<Option<EventData>, String> {
                match self.kind.as_str() {
                    $($name => {
                        let source = Value::Object(self.data.clone());
                        let data = $type::deserialize(&source).map_err(|error| format!("data：{error}"))?;
                        let data = checked(&source, data).map_err(|error| format!("data：{error}"))?;
                        Ok(Some(EventData::$type(data)))
                    })*
                    _ => Ok(None),
                }
            }
        }
    };
}

events! {
    "run.started" => RunStarted,
    "node.scheduled" => NodeScheduled,
    "node.started" => NodeStarted,
    "node.completed" => NodeCompleted,
    "node.failed" => NodeFailed,
    "node.skipped" => NodeSkipped,
    "node.cancelled" => NodeCancelled,
    "node.lease_expired" => NodeLeaseExpired,
    "node.child_started" => NodeChildStarted,
    "iteration.started" => IterationStarted,
    "iteration.completed" => IterationCompleted,
    "human.requested" => HumanRequested,
    "human.resolved" => HumanResolved,
    "timer.set" => TimerSet,
    "timer.fired" => TimerFired,
    "timer.cancelled" => TimerCancelled,
    "run.cancel_requested" => RunCancelRequested,
    "run.completed" => RunCompleted,
    "run.failed" => RunFailed,
    "run.cancelled" => RunCancelled,
    "message.delta" => MessageDelta,
    "message.completed" => MessageCompleted,
    "tool.requested" => ToolRequested,
    "tool.approval_required" => ToolApprovalRequired,
    "tool.approval_resolved" => ToolApprovalResolved,
    "tool.completed" => ToolCompleted,
    "tool.failed" => ToolFailed,
    "context.assembled" => ContextAssembled,
    "guard.decided" => GuardDecided,
    "skill.loaded" => SkillLoaded,
}

/// 内容要么直接写在里面，要么写成 *_ref，恰好一种。
fn exactly_one<A, B>(name: &str, inline: &Option<A>, reference: &Option<B>) -> Checked {
    ensure(inline.is_some() != reference.is_some(), || {
        format!("{name} 和 {name}_ref 要恰好写一个")
    })
}

/// kind 是 workflow 时有 definition 和 inputs（或 inputs_ref），是 agent 时有 agent。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RunStarted {
    pub kind: RunKind,
    pub event_schema: u64,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub plan_hash: Option<String>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub definition: Option<RunDefinition>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub agent: Option<RunAgent>,
    pub locked: Vec<LockedAsset>,
    /// 引擎受理的运行一定有
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub workspace_id: Option<String>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub traceparent: Option<String>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub inputs: Option<Map<String, Value>>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub inputs_ref: Option<String>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub parent: Option<ParentRun>,
    /// 最外层的运行是 0
    pub depth: u64,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub ancestry: Option<Vec<Ancestor>>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub derived_from: Option<DerivedFrom>,
}

checks!(
    RunStarted {
        event_schema: range(1, 1),
        plan_hash: some(hash),
        definition: some(nested),
        agent: some(nested),
        locked: each(nested),
        workspace_id: some(non_empty),
        traceparent: some(traceparent),
        inputs_ref: some(blob),
        parent: some(nested),
        depth: count,
        ancestry: some(each(nested)),
        derived_from: some(nested),
    },
    |started: &RunStarted| match started.kind {
        RunKind::Agent => ensure(started.agent.is_some(), || "缺少 agent".into()),
        RunKind::Workflow => {
            ensure(started.definition.is_some(), || "缺少 definition".into())?;
            exactly_one("inputs", &started.inputs, &started.inputs_ref)
        }
    }
);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RunKind {
    Workflow,
    Agent,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RunDefinition {
    pub name: String,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub version: Option<u64>,
    pub hash: String,
}

checks!(RunDefinition {
    name: asset_name,
    version: some(version),
    hash: hash
});

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RunAgent {
    pub name: String,
    /// 只有发布时评测跑的候选不写，它还不是版本
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub version: Option<u64>,
    pub hash: String,
}

checks!(RunAgent {
    name: asset_name,
    version: some(version),
    hash: hash
});

/// 这次运行用到的一份资产的确切版本。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct LockedAsset {
    pub kind: AssetKind,
    pub name: String,
    pub version: AssetVersion,
    pub hash: String,
}

checks!(
    LockedAsset {
        name: non_empty,
        hash: hash
    },
    |asset: &LockedAsset| {
        match (&asset.version, asset.kind) {
            (AssetVersion::SemVer(text), AssetKind::Plugin) => at("version", semver(text)),
            (AssetVersion::Number(number), kind) if kind != AssetKind::Plugin => {
                at("version", version(number))
            }
            _ => Err("插件的 version 是三段的版本号，其余是整数".into()),
        }
    }
);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AssetKind {
    Workflow,
    Agent,
    Rule,
    Skill,
    Plugin,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum AssetVersion {
    Number(u64),
    SemVer(String),
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ParentRun {
    pub run_id: String,
    /// 上级是智能体运行时没有
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub node: Option<String>,
}

checks!(ParentRun {
    run_id: run_id,
    node: some(node_path)
});

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Ancestor {
    pub kind: RunKind,
    pub name: String,
}

checks!(Ancestor { name: asset_name });

/// 局部运行沿用哪次运行的哪些节点。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DerivedFrom {
    pub run_id: String,
    pub pinned: Vec<String>,
}

checks!(DerivedFrom {
    run_id: run_id,
    pinned: both(unique, each(node_path))
});

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct NodeScheduled {
    pub node: String,
    pub attempt: u64,
    pub node_type: String,
    /// 要交给执行器的节点才有
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub kind: Option<String>,
    pub idempotency_key: String,
    /// 只有 core/foreach 有
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub item_count: Option<u64>,
}

checks!(NodeScheduled {
    node: node_path,
    attempt: version,
    node_type: node_type,
    kind: some(task_kind),
    idempotency_key: idempotency_key,
    item_count: some(count),
});

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct NodeStarted {
    pub node: String,
    pub attempt: u64,
    pub generation: u64,
    pub executor: String,
    pub task_id: String,
}

checks!(NodeStarted {
    node: node_path,
    attempt: version,
    generation: version,
    executor: executor_id,
    task_id: task_id,
});

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct NodeCompleted {
    pub node: String,
    pub attempt: u64,
    pub port: String,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub output: Option<Map<String, Value>>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub output_ref: Option<String>,
    /// 局部运行里沿用的旧结果
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub pinned: Option<bool>,
}

checks!(
    NodeCompleted {
        node: node_path,
        attempt: version,
        port: node_id,
        output_ref: some(blob),
        pinned: some(yes),
    },
    |completed: &NodeCompleted| exactly_one("output", &completed.output, &completed.output_ref)
);

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct NodeError {
    pub code: String,
    pub message: String,
    pub retryable: bool,
}

checks!(NodeError { code: non_empty });

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct NodeFailed {
    pub node: String,
    pub attempt: u64,
    pub error: NodeError,
    pub will_retry: bool,
    /// will_retry 为真时一定有
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub retry_at: Option<String>,
    /// 只会是 error，表示从 error 出口走
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub port: Option<String>,
}

checks!(
    NodeFailed {
        node: node_path,
        attempt: version,
        error: nested,
        retry_at: some(timestamp),
        port: some(|port: &String| ensure(port == "error", || "只能是 error".into())),
    },
    |failed: &NodeFailed| {
        ensure(failed.will_retry == failed.retry_at.is_some(), || {
            "will_retry 为真时要有 retry_at，为假时不能有".into()
        })?;
        ensure(!failed.will_retry || failed.port.is_none(), || {
            "will_retry 为真时不能有 port".into()
        })
    }
);

/// reason 只会是 no_inbound_taken。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct NodeSkipped {
    pub node: String,
    pub reason: String,
}

checks!(NodeSkipped {
    node: node_path,
    reason: |reason: &String| ensure(reason == "no_inbound_taken", || "只能是 no_inbound_taken"
        .into()),
});

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct NodeCancelled {
    pub node: String,
    pub attempt: u64,
    pub reason: CancelReason,
}

checks!(NodeCancelled {
    node: node_path,
    attempt: version
});

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CancelReason {
    RunCancelled,
    RunFailed,
    IterationStopped,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct NodeLeaseExpired {
    pub node: String,
    pub attempt: u64,
    pub generation: u64,
}

checks!(NodeLeaseExpired {
    node: node_path,
    attempt: version,
    generation: version
});

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct NodeChildStarted {
    pub node: String,
    pub child_run_id: String,
    pub kind: RunKind,
}

checks!(NodeChildStarted {
    node: node_path,
    child_run_id: run_id
});

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct IterationStarted {
    pub node: String,
    pub index: u64,
}

checks!(IterationStarted {
    node: node_path,
    index: count
});

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct IterationCompleted {
    pub node: String,
    pub index: u64,
    pub status: IterationStatus,
}

checks!(IterationCompleted {
    node: node_path,
    index: count
});

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum IterationStatus {
    Ok,
    Failed,
    Dropped,
    Cancelled,
}

/// 节点没有输入时 input 和 input_ref 都没有。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HumanRequested {
    pub node: String,
    pub decisions: Vec<Decision>,
    #[serde(
        default,
        deserialize_with = "TypeDesc::from_message",
        skip_serializing_if = "Option::is_none"
    )]
    pub form: Option<TypeDesc>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub input: Option<Map<String, Value>>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub input_ref: Option<String>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub expires_at: Option<String>,
}

checks!(
    HumanRequested {
        node: node_path,
        decisions: both(items(1, 8), each(nested)),
        form: some(object),
        input_ref: some(blob),
        expires_at: some(timestamp),
    },
    |requested: &HumanRequested| {
        ensure(
            requested.input.is_none() || requested.input_ref.is_none(),
            || "input 和 input_ref 只能写一个".into(),
        )
    }
);

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Decision {
    pub id: String,
    pub label: String,
}

checks!(Decision { id: node_id });

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HumanResolved {
    pub node: String,
    pub decision: String,
    pub by: String,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub payload: Option<Map<String, Value>>,
}

checks!(HumanResolved {
    node: node_path,
    decision: node_id,
    by: non_empty
});

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TimerSet {
    pub timer_id: String,
    pub node: String,
    pub purpose: TimerPurpose,
    pub fire_at: String,
}

checks!(TimerSet {
    timer_id: timer_id,
    node: node_path,
    fire_at: timestamp
});

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TimerPurpose {
    Retry,
    Timeout,
    HumanTimeout,
    Wait,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TimerFired {
    pub timer_id: String,
}

checks!(TimerFired { timer_id: timer_id });

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TimerCancelled {
    pub timer_id: String,
}

checks!(TimerCancelled { timer_id: timer_id });

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RunCancelRequested {
    pub by: String,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub reason: Option<String>,
}

checks!(RunCancelRequested { by: non_empty });

/// 工作流运行写 outputs 或 outputs_ref，智能体运行写 output。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RunCompleted {
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub outputs: Option<Map<String, Value>>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub outputs_ref: Option<String>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub output: Option<String>,
    /// 模型因为长度上限停下，只和 output 一起写
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub truncated: Option<bool>,
}

checks!(
    RunCompleted {
        outputs_ref: some(blob),
        truncated: some(yes)
    },
    |completed: &RunCompleted| {
        if completed.output.is_some() {
            return ensure(
                completed.outputs.is_none() && completed.outputs_ref.is_none(),
                || "output 和 outputs 只能写一种".into(),
            );
        }
        ensure(completed.truncated.is_none(), || {
            "truncated 只能和 output 一起写".into()
        })?;
        exactly_one("outputs", &completed.outputs, &completed.outputs_ref)
    }
);

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RunFailed {
    pub error: RunError,
}

checks!(RunFailed { error: nested });

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RunError {
    pub code: String,
    pub message: String,
    /// 只有工作流运行会写
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub node: Option<String>,
    /// 只有智能体运行会写
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub details: Option<Map<String, Value>>,
}

checks!(
    RunError {
        code: non_empty,
        node: some(node_path)
    },
    |error: &RunError| {
        ensure(error.node.is_none() || error.details.is_none(), || {
            "node 和 details 不会一起出现".into()
        })
    }
);

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RunCancelled {}

checks!(RunCancelled {});

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MessageDelta {
    pub message_id: String,
    pub delta: String,
}

checks!(MessageDelta {
    message_id: prefixed("msg_"),
    delta: non_empty
});

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MessageCompleted {
    pub message_id: String,
    pub content: String,
}

checks!(MessageCompleted {
    message_id: prefixed("msg_"),
    content: non_empty
});

/// 模型给的参数不是合法 JSON 时 arguments 是 None（写成 null），原文在 raw_arguments。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ToolRequested {
    pub call_id: String,
    pub name: String,
    #[serde(deserialize_with = "Option::deserialize")]
    pub arguments: Option<Map<String, Value>>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub raw_arguments: Option<String>,
}

checks!(
    ToolRequested {
        call_id: prefixed("call_")
    },
    |requested: &ToolRequested| {
        ensure(
            requested.arguments.is_some() || requested.raw_arguments.is_some(),
            || "arguments 是 null 时要有 raw_arguments".into(),
        )
    }
);

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ToolApprovalRequired {
    pub call_id: String,
    pub name: String,
    pub arguments: Map<String, Value>,
}

checks!(ToolApprovalRequired {
    call_id: prefixed("call_"),
    name: non_empty
});

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ToolApprovalResolved {
    pub call_id: String,
    pub decision: ApprovalDecision,
    pub arguments: Map<String, Value>,
}

checks!(ToolApprovalResolved {
    call_id: prefixed("call_")
});

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ApprovalDecision {
    Approve,
    Reject,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ToolCompleted {
    pub call_id: String,
    pub result: Value,
}

checks!(ToolCompleted {
    call_id: prefixed("call_")
});

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ToolFailed {
    pub call_id: String,
    pub error: ToolError,
}

checks!(ToolFailed {
    call_id: prefixed("call_"),
    error: nested
});

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ToolError {
    pub code: String,
    pub message: String,
}

checks!(ToolError { code: non_empty });

/// 一步请求的上下文，segments 按发给模型的先后排。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ContextAssembled {
    pub step: u64,
    pub budget_chars: u64,
    pub segments: Vec<ContextSegment>,
}

checks!(ContextAssembled {
    step: count,
    budget_chars: count,
    segments: each(nested)
});

/// trimmed、overridden_by、inactive 至多带一个，带了就是没进这次请求。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ContextSegment {
    /// 不是枚举，不认识的照常列出来
    pub kind: String,
    pub source: String,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub scope: Option<Scope>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub version: Option<u64>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub hash: Option<String>,
    /// 这一段正文的码点数
    pub chars: u64,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub pinned: Option<bool>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub trimmed: Option<bool>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub overridden_by: Option<Scope>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub inactive: Option<String>,
}

checks!(
    ContextSegment {
        kind: word,
        source: non_empty,
        version: some(version),
        hash: some(hash),
        chars: count,
        pinned: some(yes),
        trimmed: some(yes),
        overridden_by: some(|scope: &Scope| ensure(*scope != Scope::Global, || {
            "只能是 workspace 或 agent".into()
        })),
        inactive: some(word),
    },
    |segment: &ContextSegment| {
        let marks = [
            segment.trimmed.is_some(),
            segment.overridden_by.is_some(),
            segment.inactive.is_some(),
        ];
        ensure(marks.into_iter().filter(|mark| *mark).count() <= 1, || {
            "trimmed、overridden_by、inactive 至多带一个".into()
        })
    }
);

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GuardDecided {
    pub call_id: String,
    pub tool: String,
    pub effect: GuardEffect,
    /// 起作用的那条规则，没有规则命中时没有
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub rule: Option<DecidingRule>,
}

checks!(GuardDecided {
    call_id: prefixed("call_"),
    tool: non_empty,
    rule: some(nested)
});

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DecidingRule {
    pub name: String,
    pub version: u64,
    pub scope: Scope,
}

checks!(DecidingRule {
    name: asset_name,
    version: version
});

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SkillLoaded {
    pub name: String,
    pub version: u64,
    /// 2 是正文，3 是附带的文件
    pub layer: u64,
    pub chars: u64,
    pub by: LoadedBy,
}

checks!(SkillLoaded {
    name: non_empty,
    version: version,
    layer: range(2, 3),
    chars: count
});

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum LoadedBy {
    Model,
    User,
}

// ---- 执行器协议 ----

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ClaimRequest {
    pub executor_id: String,
    /// 完整的任务类型，或以 /* 结尾的前缀
    pub kinds: Vec<String>,
    pub max_tasks: u64,
    pub wait_ms: u64,
}

checks!(ClaimRequest {
    executor_id: executor_id,
    kinds: both(items(1, 32), each(tool_selector)),
    max_tasks: range(1, 16),
    wait_ms: range(0, 30_000),
});

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ClaimResponse {
    pub tasks: Vec<Task>,
}

checks!(ClaimResponse {
    tasks: both(items(0, 16), each(nested))
});

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Task {
    pub task_id: String,
    pub run_id: String,
    pub node: String,
    pub node_type: String,
    pub type_version: u64,
    pub kind: String,
    pub attempt: u64,
    pub generation: u64,
    pub idempotency_key: String,
    pub lease_ms: u64,
    pub lease_expires_at: String,
    pub deadline_at: String,
    pub params: Params,
    pub input: Map<String, Value>,
    pub context: TaskContext,
}

checks!(Task {
    task_id: task_id,
    run_id: run_id,
    node: node_path,
    node_type: node_type,
    type_version: version,
    kind: task_kind,
    attempt: version,
    generation: version,
    idempotency_key: idempotency_key,
    lease_ms: version,
    lease_expires_at: timestamp,
    deadline_at: timestamp,
    params: values(literal),
    context: nested,
});

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TaskContext {
    pub workspace_id: String,
    pub depth: u64,
    pub locked: Vec<LockedAsset>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub traceparent: Option<String>,
}

checks!(TaskContext {
    workspace_id: non_empty,
    depth: count,
    locked: each(nested),
    traceparent: some(traceparent),
});

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HeartbeatRequest {
    pub executor_id: String,
    pub generation: u64,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub progress: Option<Progress>,
}

checks!(HeartbeatRequest {
    executor_id: executor_id,
    generation: version
});

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Progress {
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HeartbeatResponse {
    pub lease_expires_at: String,
    pub cancel: bool,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub cancel_reason: Option<CancelReason>,
}

checks!(
    HeartbeatResponse {
        lease_expires_at: timestamp
    },
    |response: &HeartbeatResponse| {
        ensure(response.cancel == response.cancel_reason.is_some(), || {
            "cancel 为真时要有 cancel_reason，为假时不能有".into()
        })
    }
);

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CompleteRequest {
    pub executor_id: String,
    pub generation: u64,
    pub port: String,
    pub output: Map<String, Value>,
    /// 智能体节点起的那次运行
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub child_run_id: Option<String>,
}

checks!(CompleteRequest {
    executor_id: executor_id,
    generation: version,
    port: node_id,
    child_run_id: some(run_id),
});

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FailRequest {
    pub executor_id: String,
    pub generation: u64,
    pub error: TaskError,
}

checks!(FailRequest {
    executor_id: executor_id,
    generation: version,
    error: nested
});

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TaskError {
    pub code: String,
    pub message: String,
    pub retryable: bool,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub details: Option<Map<String, Value>>,
}

checks!(TaskError { code: non_empty });

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AcceptedResponse {
    /// 总是 true
    pub accepted: bool,
}

checks!(AcceptedResponse { accepted: yes });

/// 各个内部接口的错误响应。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ErrorResponse {
    pub error: ErrorBody,
}

checks!(ErrorResponse { error: nested });

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ErrorBody {
    /// 读到不认识的错误码照常收下
    pub code: String,
    pub message: String,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub details: Option<Map<String, Value>>,
}

checks!(ErrorBody { code: non_empty });
