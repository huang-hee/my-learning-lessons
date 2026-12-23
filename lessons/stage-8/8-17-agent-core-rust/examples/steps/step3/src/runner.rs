use std::{
    collections::HashMap,
    panic::AssertUnwindSafe,
    sync::{Arc, Mutex},
};

use futures_util::{FutureExt, StreamExt, pin_mut};
use serde_json::{Value, json};
use tokio::time::timeout;
use tokio_util::sync::CancellationToken;

use crate::{
    config::Config,
    db::{self, CreateRun, Database, Outcome},
    domain::{Problem, Result, Run, Status, id},
    model::{self, ModelCall, Part},
    tools,
};

#[derive(Clone)]
pub struct App {
    pub config: Arc<Config>,
    pub db: Database,
    pub shutdown: CancellationToken,
    active: Arc<Mutex<HashMap<String, CancellationToken>>>,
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
        // 即使 HTTP 客户端断开，提交过的 queued 任务也必须交给执行器。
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
        let cancel = self.shutdown.child_token();
        self.active
            .lock()
            .map_err(Problem::internal)?
            .insert(run_id.clone(), cancel.clone());
        let app = self.clone();
        tokio::spawn(async move { app.supervise(&run_id, cancel, app.execute(&run_id)).await });
        Ok(())
    }

    /// 执行到结束或被取消；执行出错、崩溃时写入 failed。
    async fn supervise(
        &self,
        run_id: &str,
        cancel: CancellationToken,
        execution: impl Future<Output = Result<()>>,
    ) {
        // 接住 panic：没有人写终态的话，任务会一直停在 running，会话也一直被占用。
        let execution = AssertUnwindSafe(execution).catch_unwind();
        let end = tokio::select! {
            biased;
            _ = cancel.cancelled() => Ok(()),
            end = execution => end.unwrap_or_else(|_| Err(Problem::internal("任务执行时崩溃")))
        };
        if let Err(error) = end
            && error.code != "run_inactive"
            && !cancel.is_cancelled()
        {
            let id = run_id.to_owned();
            if let Err(error) = self
                .db
                .write(move |tx| db::finish(tx, db::get_run(tx, &id)?, Outcome::Failed(error)))
                .await
            {
                eprintln!("无法记录任务失败：{}", error.code);
            }
        }
        if let Ok(mut active) = self.active.lock() {
            active.remove(run_id);
        }
    }

    pub async fn cancel(&self, run_id: String, owner: String) -> Result<Run> {
        self.db
            .read(move |conn| db::owned_run(conn, &run_id, &owner))
            .await?;
        Err(Problem::unfinished("课文第 4 步：实现 cancel"))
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
        let first_run_id = run_id.to_owned();
        let mut messages = self
            .db
            .write(move |tx| db::start_run(tx, &first_run_id))
            .await?;
        loop {
            let run = run_id.to_owned();
            self.db.write(move |tx| db::next_step(tx, &run)).await?;
            let message_id = id("msg");
            let (content, calls, truncated) = timeout(
                self.config.model.timeout,
                self.read_reply(run_id, &message_id, &messages),
            )
            .await
            .map_err(|_| Problem::new("llm_timeout", "模型请求超时"))??;
            let done = calls.is_empty();
            let id = run_id.to_owned();
            let reply = content.clone();
            self.db
                .write(move |tx| {
                    let run = db::require_status(tx, &id, Status::Running)?;
                    db::record_reply(tx, &run, &message_id, &reply)?;
                    if done {
                        let output = reply;
                        db::finish(tx, run, Outcome::Completed { output, truncated })?;
                    }
                    Ok(())
                })
                .await?;
            if done {
                return Ok(());
            }

            messages.push(json!({
                "role": "assistant",
                "content": (!content.is_empty()).then_some(content),
                "tool_calls": calls.iter().map(ModelCall::for_model).collect::<Vec<_>>()
            }));
            for call in calls {
                let result = self.handle_tool(run_id, &call).await?;
                messages.push(json!({"role": "tool", "tool_call_id": call.id, "content": result}));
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
                    let id = run_id.to_owned();
                    let message = message_id.to_owned();
                    self.db
                        .write(move |tx| db::record_delta(tx, &id, &message, &delta))
                        .await?;
                }
                Part::Done { calls, truncated } => return Ok((content, calls, truncated)),
            }
        }
        Err(Problem::new(
            "llm_stream_interrupted",
            "模型的流在 [DONE] 之前结束",
        ))
    }

    async fn handle_tool(&self, _run_id: &str, _call: &ModelCall) -> Result<String> {
        Err(Problem::unfinished("课文第 4 步：实现 handle_tool"))
    }

    async fn tool_output(
        &self,
        _run_id: &str,
        _call_id: &str,
        _name: &str,
        _arguments: Option<Value>,
    ) -> Result<tools::ToolOutput> {
        Err(Problem::unfinished("课文第 4 步：实现 tool_output"))
    }

    async fn wait_for_approval(
        &self,
        _run_id: &str,
        _call_id: &str,
        _name: &str,
        _arguments: Value,
    ) -> Result<Value> {
        Err(Problem::unfinished("课文第 4 步：实现 wait_for_approval"))
    }
}

#[cfg(test)]
mod tests {
    use std::{collections::HashSet, time::Duration};

    use super::*;
    use crate::config::ModelConfig;

    #[tokio::test]
    async fn a_crashed_execution_ends_the_run_as_failed() {
        let path = std::env::temp_dir().join(id("agent-core-rust-test"));
        let config = Config {
            host: "127.0.0.1".into(),
            port: 0,
            db_path: path.join("a.db"),
            api_key_hashes: HashSet::new(),
            cors_origins: HashSet::new(),
            heartbeat: Duration::from_secs(1),
            tool_timeout: Duration::from_secs(1),
            model: ModelConfig {
                base_url: "http://127.0.0.1:1/v1".into(),
                api_key: String::new(),
                name: "mock".into(),
                timeout: Duration::from_secs(1),
            },
        };
        let db = Database::open(&config.db_path).unwrap();
        let app = App::new(config, db).unwrap();
        let args = CreateRun {
            owner: "owner".into(),
            input: "崩溃".into(),
            session_id: None,
            key: None,
        };
        let (run, _) = app.db.write(|tx| db::create_run(tx, args)).await.unwrap();

        app.supervise(&run.id, CancellationToken::new(), async {
            panic!("测试用的崩溃")
        })
        .await;

        let run = app
            .db
            .read(move |conn| db::get_run(conn, &run.id))
            .await
            .unwrap();
        assert_eq!(run.status, Status::Failed);
        assert_eq!(run.error.unwrap().code, "internal_error");
        drop(app);
        let _ = std::fs::remove_dir_all(path);
    }
}
