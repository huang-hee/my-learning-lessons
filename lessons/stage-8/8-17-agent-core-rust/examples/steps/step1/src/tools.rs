use std::{sync::OnceLock, time::Duration};

use serde_json::{Map, Value, json};

use crate::domain::{Problem, Result};

#[derive(Clone, Copy)]
pub enum Tool {
    Calculator,
    SaveNote,
    SlowTask,
}

pub enum ToolOutput {
    Value(Value),
    Note { title: String, content: String },
}

const TOOLS: [Tool; 3] = [Tool::Calculator, Tool::SaveNote, Tool::SlowTask];

impl Tool {
    pub fn named(name: &str) -> Option<Self> {
        TOOLS.into_iter().find(|tool| tool.name() == name)
    }

    fn name(self) -> &'static str {
        match self {
            Self::Calculator => "calculator",
            Self::SaveNote => "save_note",
            Self::SlowTask => "slow_task",
        }
    }

    pub fn requires_approval(self) -> bool {
        matches!(self, Self::SaveNote)
    }

    fn schema(self) -> &'static Value {
        static SCHEMA: OnceLock<Value> = OnceLock::new();
        let schemas = SCHEMA.get_or_init(|| {
            serde_json::from_str(include_str!("tools.schema.json")).expect("合法的工具 Schema")
        });
        &schemas["$defs"][format!("{}_arguments", self.name())]
    }

    pub fn validate(self, args: &Map<String, Value>) -> Vec<String> {
        let properties = self.schema()["properties"]
            .as_object()
            .expect("工具参数 Schema 含 properties");
        let mut invalid = Vec::new();
        for (field, rules) in properties {
            if !args
                .get(field)
                .is_some_and(|value| valid_value(value, rules))
            {
                invalid.push(field.clone());
            }
        }
        invalid.extend(
            args.keys()
                .filter(|key| !properties.contains_key(*key))
                .cloned(),
        );
        invalid
    }

    pub async fn execute(self, args: &Map<String, Value>) -> Result<ToolOutput> {
        // 调用前统一按工具 Schema 验证参数。
        match self {
            Self::Calculator => {
                let expression = args["expression"].as_str().expect("已校验表达式");
                let value = evaluate(expression)?;
                Ok(ToolOutput::Value(json!({"value": number(value)})))
            }
            Self::SaveNote => Ok(ToolOutput::Note {
                title: args["title"].as_str().expect("已校验标题").into(),
                content: args["content"].as_str().expect("已校验内容").into(),
            }),
            Self::SlowTask => {
                let seconds = args["seconds"].as_f64().expect("已校验时间") as u64;
                tokio::time::sleep(Duration::from_secs(seconds)).await;
                Ok(ToolOutput::Value(json!({"done": true})))
            }
        }
    }
}

/// `serde_json` 把 `3.0_f64` 写成 `3.0`。整数值转成 i64，写出来才是 `3`；`-0.0` 也随之变成 `0`。
/// 超过 2^53 时 f64 已经表示不了每一个整数，保持原样。
fn number(value: f64) -> Value {
    const MAX_SAFE: f64 = 9_007_199_254_740_992.0;
    if value.fract() == 0.0 && value.abs() <= MAX_SAFE {
        json!(value as i64)
    } else {
        json!(value)
    }
}

fn valid_value(value: &Value, rules: &Value) -> bool {
    // 工具 Schema 只用整数、字符串和 calculator 的字符白名单。
    match rules["type"].as_str() {
        Some("integer") => value.as_f64().is_some_and(|number| {
            number.fract() == 0.0
                && number >= rules["minimum"].as_f64().expect("Schema 有整数下限")
                && number <= rules["maximum"].as_f64().expect("Schema 有整数上限")
        }),
        Some("string") => value.as_str().is_some_and(|text| {
            let size = text.chars().count() as u64;
            size >= rules["minLength"].as_u64().expect("Schema 有长度下限")
                && size <= rules["maxLength"].as_u64().expect("Schema 有长度上限")
                && (rules["pattern"].is_null()
                    || text
                        .bytes()
                        .all(|byte| b"0123456789+-*/(). ".contains(&byte)))
        }),
        _ => false,
    }
}

pub fn definitions() -> Vec<Value> {
    TOOLS
        .into_iter()
        .map(|tool| {
            json!({
                "type": "function",
                "function": {
                    "name": tool.name(),
                    "description": tool.schema()["description"],
                    "parameters": tool.schema()
                }
            })
        })
        .collect()
}

fn tool_error(message: &str) -> Problem {
    Problem::new("tool_error", message)
}

// expression = term (('+' | '-') term)*
// term       = factor (('*' | '/') factor)*
// factor     = ('+' | '-') factor | number | '(' expression ')'
fn evaluate(source: &str) -> Result<f64> {
    let mut parser = Parser { remaining: source };
    let value = parser.expression()?;
    if !parser.remaining.trim_start_matches(' ').is_empty() {
        return Err(tool_error("表达式尾部有多余字符"));
    }
    if !value.is_finite() {
        return Err(tool_error("计算结果不是有限数值"));
    }
    Ok(value)
}

struct Parser<'a> {
    remaining: &'a str,
}

impl Parser<'_> {
    fn consume(&mut self, symbol: char) -> bool {
        self.remaining = self.remaining.trim_start_matches(' ');
        if let Some(rest) = self.remaining.strip_prefix(symbol) {
            self.remaining = rest;
            return true;
        }
        false
    }

    fn expression(&mut self) -> Result<f64> {
        let mut value = self.term()?;
        loop {
            if self.consume('+') {
                value += self.term()?;
            } else if self.consume('-') {
                value -= self.term()?;
            } else {
                return Ok(value);
            }
        }
    }

    fn term(&mut self) -> Result<f64> {
        let mut value = self.factor()?;
        loop {
            if self.consume('*') {
                value *= self.factor()?;
            } else if self.consume('/') {
                let divisor = self.factor()?;
                if divisor == 0.0 {
                    return Err(tool_error("除数不能为零"));
                }
                value /= divisor;
            } else {
                return Ok(value);
            }
        }
    }

    fn factor(&mut self) -> Result<f64> {
        if self.consume('+') {
            return self.factor();
        }
        if self.consume('-') {
            return Ok(-self.factor()?);
        }
        if self.consume('(') {
            let value = self.expression()?;
            return if self.consume(')') {
                Ok(value)
            } else {
                Err(tool_error("表达式缺少右括号"))
            };
        }
        let length = self
            .remaining
            .bytes()
            .take_while(|byte| byte.is_ascii_digit() || *byte == b'.')
            .count();
        let (number, rest) = self.remaining.split_at(length);
        self.remaining = rest;
        number
            .parse()
            .map_err(|_| tool_error("表达式中的数字不合法"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn calculator_obeys_precedence_and_rejects_invalid_math() {
        assert_eq!(evaluate("2 + 3 * -(.5 + .5)").unwrap(), -1.0);
        assert_eq!(evaluate("8 / 2 / 2").unwrap(), 2.0);
        for invalid in ["1 / 0", "(2 + 3", "1..0 + 2", "1 2", "2 + javascript()"] {
            assert!(evaluate(invalid).is_err());
        }
    }

    #[test]
    fn integral_results_are_written_without_a_fraction() {
        for (value, text) in [(3.0, "3"), (-0.0, "0"), (-5.0, "-5"), (3.5, "3.5")] {
            assert_eq!(number(value).to_string(), text);
        }
    }

    #[test]
    fn tool_schema_validates_code_points_and_extra_fields() {
        let note = json!({"title": "😀".repeat(100), "content": "x"});
        assert!(
            Tool::SaveNote
                .validate(note.as_object().unwrap())
                .is_empty()
        );
        let note = json!({"title": "😀".repeat(101), "content": "x", "extra": true});
        assert_eq!(
            Tool::SaveNote.validate(note.as_object().unwrap()),
            ["title", "extra"]
        );
        let wait = json!({"seconds": 1.5});
        assert_eq!(
            Tool::SlowTask.validate(wait.as_object().unwrap()),
            ["seconds"]
        );
    }
}
