use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
};

use futures_util::{StreamExt, pin_mut};
use serde_json::{Value, json};
use tokio::{sync::broadcast::error::RecvError, task::AbortHandle, time::timeout};
use tokio_util::sync::CancellationToken;

use crate::{
    config::Config,
    db::{self, CreateRun, Database, Outcome},
    domain::{Problem, Result, Run, Status, id},
    model::{self, ModelCall, Part},
    tools::{self, Tool},
};

#[derive(Clone)]
pub struct App {
    pub config: Arc<Config>,
    pub db: Database,
    pub shutdown: CancellationToken,
    active: Arc<Mutex<HashMap<String, AbortHandle>>>,
    client: reqwest::Client,
    tools: Arc<Vec<Value>>,
}

impl App {
    pub fn new(config: Config, db: Database) -> std::result::Result<Self, reqwest::Error> {
        let client = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .retry(reqwest::retry::never())
            // reqwest 默认读取 HTTP_PROXY、ALL_PROXY 等环境变量，
            // 开着系统代理时，发往本机模拟模型的请求也会被转给代理。
            .no_proxy()
            .build()?;
        Ok(Self {
            config: Arc::new(config),
            db,
            shutdown: CancellationToken::new(),
            active: Arc::new(Mutex::new(HashMap::new())),
            client,
            tools: Arc::new(tools::definitions()),
        })
    }

    pub async fn create_run(&self, args: CreateRun) -> Result<(Run, bool)> {
        let app = self.clone();
        tokio::spawn(async move {
            let (run, created) = app.db.write(move |tx| db::create_run(tx, args)).await?;
            if created {
                app.spawn_run(run.id.clone())?;
            }
            Ok((run, created))
        })
        .await
        .map_err(Problem::internal)?
    }

    fn spawn_run(&self, run_id: String) -> Result<()> {
        // 两层任务：里层执行，可以 abort；外层看它怎么结束的
        let (app, id_) = (self.clone(), run_id.clone());
        let mut active = self.active.lock().map_err(Problem::internal)?;
        let inner = tokio::spawn(async move { app.execute(&id_).await });
        active.insert(run_id.clone(), inner.abort_handle());
        drop(active);
        let app = self.clone();
        tokio::spawn(async move {
            let problem = match inner.await {
                Ok(Ok(())) => None,
                Ok(Err(problem)) if problem.code == "run_inactive" => None,
                Ok(Err(problem)) => Some(problem),
                Err(error) if error.is_cancelled() => None,
                Err(error) => Some(Problem::internal(error)),
            };
            if let Some(problem) = problem {
                let id = run_id.clone();
                let _ = app
                    .db
                    .write(move |tx| {
                        let run = db::get_run(tx, &id)?;
                        db::finish(tx, run, Outcome::Failed(problem))
                    })
                    .await;
            }
            if let Ok(mut active) = app.active.lock() {
                active.remove(&run_id);
            }
        });
        Ok(())
    }

    pub async fn cancel(&self, run_id: String, owner: String) -> Result<Run> {
        let app = self.clone();
        tokio::spawn(async move {
            let id = run_id.clone();
            let run = app
                .db
                .write(move |tx| {
                    let run = db::owned_run(tx, &id, &owner)?;
                    db::finish(tx, run, Outcome::Cancelled)
                })
                .await?;
            if run.status == Status::Cancelled
                && let Some(task) = app.active.lock().map_err(Problem::internal)?.get(&run_id)
            {
                task.abort();
            }
            Ok(run)
        })
        .await
        .map_err(Problem::internal)?
    }

    pub async fn require_call(&self, run_id: String, call_id: String, owner: String) -> Result<()> {
        self.db
            .read(move |conn| {
                db::owned_run(conn, &run_id, &owner)?;
                db::get_call(conn, &run_id, &call_id)?;
                Ok(())
            })
            .await
    }

    pub async fn decide(
        &self,
        run_id: String,
        call_id: String,
        owner: String,
        decision: String,
        arguments: Option<Value>,
    ) -> Result<Run> {
        self.db
            .write(move |tx| {
                db::apply_decision(tx, &run_id, &call_id, &owner, &decision, arguments)
            })
            .await
    }

    async fn execute(&self, run_id: &str) -> Result<()> {
        let id_ = run_id.to_owned();
        let mut messages = self.db.write(move |tx| db::start_run(tx, &id_)).await?;
        loop {
            let id_ = run_id.to_owned();
            self.db.write(move |tx| db::next_step(tx, &id_)).await?;
            let message_id = id("msg");
            let (content, calls, truncated) = timeout(
                self.config.model.timeout,
                self.read_reply(run_id, &message_id, &messages),
            )
            .await
            .map_err(|_| Problem::new("llm_timeout", "模型超时"))??;

            let id_ = run_id.to_owned();
            let text = content.clone();
            let done = calls.is_empty();
            self.db
                .write(move |tx| {
                    let run = db::require_status(tx, &id_, Status::Running)?;
                    db::record_reply(tx, &run, &message_id, &text)?;
                    if done {
                        let run = db::get_run(tx, &id_)?;
                        db::finish(
                            tx,
                            run,
                            Outcome::Completed {
                                output: text,
                                truncated,
                            },
                        )?;
                    }
                    Ok(())
                })
                .await?;
            if done {
                return Ok(());
            }
            messages.push(json!({
                "role": "assistant",
                "content": content,
                "tool_calls": calls.iter().map(ModelCall::for_model).collect::<Vec<_>>(),
            }));
            for call in &calls {
                let content = self.handle_tool(run_id, call).await?;
                messages.push(json!({"role": "tool", "tool_call_id": call.id, "content": content}));
            }
        }
    }

    async fn read_reply(
        &self,
        run_id: &str,
        message_id: &str,
        messages: &[Value],
    ) -> Result<(String, Vec<ModelCall>, bool)> {
        let parts = model::reply(&self.client, &self.config.model, messages, &self.tools);
        pin_mut!(parts);
        let mut content = String::new();
        while let Some(part) = parts.next().await {
            match part? {
                Part::Text(delta) => {
                    content.push_str(&delta);
                    let (run_id, message_id) = (run_id.to_owned(), message_id.to_owned());
                    self.db
                        .write(move |tx| db::record_delta(tx, &run_id, &message_id, &delta))
                        .await?;
                }
                Part::Done { calls, truncated } => return Ok((content, calls, truncated)),
            }
        }
        Err(Problem::new("llm_stream_interrupted", "模型的回复中断了"))
    }

    async fn handle_tool(&self, run_id: &str, call: &ModelCall) -> Result<String> {
        let call_id = id("call");
        let arguments = serde_json::from_str::<Value>(&call.arguments)
            .ok()
            .filter(Value::is_object);
        {
            let (run_id, call_id, name) = (run_id.to_owned(), call_id.clone(), call.name.clone());
            let (raw, arguments) = (call.arguments.clone(), arguments.clone());
            self.db
                .write(move |tx| {
                    db::request_tool(tx, &run_id, &call_id, &name, &raw, arguments.as_ref())
                })
                .await?;
        }
        let outcome = self
            .tool_output(run_id, &call_id, &call.name, arguments)
            .await;
        if let Err(problem) = &outcome
            && matches!(problem.code.as_str(), "run_inactive" | "internal_error")
        {
            return Err(problem.clone());
        }
        let (run_id, name) = (run_id.to_owned(), call.name.clone());
        self.db
            .write(move |tx| db::settle_tool(tx, &run_id, &call_id, &name, outcome))
            .await
    }

    async fn tool_output(
        &self,
        run_id: &str,
        call_id: &str,
        name: &str,
        arguments: Option<Value>,
    ) -> Result<tools::ToolOutput> {
        let Some(mut arguments) = arguments else {
            return Err(Problem::new("invalid_tool_arguments", "参数不是 JSON 对象"));
        };
        let Some(tool) = Tool::named(name) else {
            return Err(Problem::new("unknown_tool", "没有这个工具"));
        };
        let fields = tool.validate(arguments.as_object().expect("是对象"));
        if !fields.is_empty() {
            return Err(Problem::new(
                "invalid_tool_arguments",
                format!("参数不合法：{}", fields.join("、")),
            ));
        }
        if tool.requires_approval() {
            arguments = self
                .wait_for_approval(run_id, call_id, name, arguments)
                .await?;
        }
        timeout(
            self.config.tool_timeout,
            tool.execute(arguments.as_object().expect("是对象")),
        )
        .await
        .map_err(|_| Problem::new("tool_timeout", "工具执行超时"))?
    }

    async fn wait_for_approval(
        &self,
        run_id: &str,
        call_id: &str,
        name: &str,
        arguments: Value,
    ) -> Result<Value> {
        let mut changes = self.db.subscribe();
        {
            let (run_id, call_id, name) = (run_id.to_owned(), call_id.to_owned(), name.to_owned());
            self.db
                .write(move |tx| db::await_approval(tx, &run_id, &call_id, &name, &arguments))
                .await?;
        }
        loop {
            let (run, call) = (run_id.to_owned(), call_id.to_owned());
            let call = self
                .db
                .read(move |conn| db::get_call(conn, &run, &call))
                .await?;
            match (call.status.as_str(), call.decision.as_deref()) {
                ("decided", Some("approve")) => return Ok(serde_json::from_str(&call.arguments)?),
                ("decided", _) => return Err(Problem::new("tool_rejected", "用户拒绝了")),
                ("abandoned", _) => return Err(Problem::new("run_inactive", "任务已经结束")),
                _ => {
                    if let Err(RecvError::Closed) = changes.recv().await {
                        return Err(Problem::internal("数据库已关闭"));
                    }
                }
            }
        }
    }
}
