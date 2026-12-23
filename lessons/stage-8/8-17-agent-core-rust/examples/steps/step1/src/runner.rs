use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
};

use serde_json::Value;
use tokio_util::sync::CancellationToken;

use crate::{
    config::Config,
    db::{self, CreateRun, Database},
    domain::{Problem, Result, Run},
    model::ModelCall,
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
        self.db.write(move |tx| db::create_run(tx, args)).await
    }

    fn spawn_run(&self, _run_id: String) -> Result<()> {
        Err(Problem::unfinished("课文第 3 步：实现 spawn_run"))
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

    async fn execute(&self, _run_id: &str) -> Result<()> {
        Err(Problem::unfinished("课文第 3 步：实现 execute"))
    }

    async fn read_reply(
        &self,
        _run_id: &str,
        _message_id: &str,
        _messages: &[Value],
    ) -> Result<(String, Vec<ModelCall>, bool)> {
        Err(Problem::unfinished("课文第 3 步：实现 read_reply"))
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
