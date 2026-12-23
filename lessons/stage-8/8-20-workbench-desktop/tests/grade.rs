mod harness;

use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::time::Instant;

use agent_workbench::reports::ReportDraft;
use agent_workbench::system::question;
use harness::*;
use serde_json::{Value, json};
use tauri::utils::config::{Csp, CspDirectiveSources};

// ---------- 读制度 ----------

fn ask(desk: &Desktop, library: &str, question: &str) -> Reply {
    desk.call(
        "ask_policy",
        json!({ "library": library, "question": question }),
    )
}

#[test]
fn answers_match_policies() {
    let desk = desktop();
    let cases = [
        ("travel", "过夜能报多少？", 2, "住宿每晚最高报销 650 元。"),
        (
            "travel",
            "第 1 版的住宿标准",
            1,
            "住宿每晚最高报销 500 元。",
        ),
        ("travel", "高铁能报哪种座位？", 1, "高铁只可报销二等座。"),
        ("finance", "住宿标准", 1, "住宿每晚最高报销 450 元。"),
    ];
    for (library, question, version, answer) in cases {
        let what = format!("在 {library} 里问「{question}」");
        let reply = succeeded(ask(&desk, library, question), &what);
        same(
            &reply["answer"],
            &json!(answer),
            &format!("{what}，答案不对"),
        );
        let citation = &reply["citations"][0];
        same(
            &citation["version"],
            &json!(version),
            &format!("{what}，引用的版本不对"),
        );

        let arguments = json!({
            "library": citation["kbId"],
            "document": citation["doc_id"],
            "version": citation["version"],
        });
        let policy = succeeded(desk.call("read_policy", arguments), "read_policy");
        let position = |name: &str| citation[name].as_u64().unwrap_or(0) as usize;
        let (start, end) = (position("start"), position("end"));
        let markdown = policy["markdown"].as_str().unwrap_or_default();
        let excerpt: String = markdown.chars().skip(start).take(end - start).collect();
        same(
            &json!(excerpt),
            &json!(answer),
            &format!("{what}，引用位置对不上原文"),
        );
    }
}

#[test]
fn refuses_with_code() {
    let desk = desktop();
    refused(
        ask(&desk, "travel", "   "),
        "invalid_question",
        "问题是空白",
    );
    let long = "问".repeat(241);
    refused(
        ask(&desk, "travel", &long),
        "invalid_question",
        "问题有 241 个字",
    );
    refused(
        ask(&desk, "hr", "住宿标准"),
        "unknown_policy",
        "没有 hr 这个库",
    );
    let arguments = json!({ "library": "travel", "document": "expense-policy", "version": 9 });
    let reply = desk.call("read_policy", arguments);
    refused(reply, "unknown_policy", "没有第 9 版");

    let reply = succeeded(ask(&desk, "travel", "食堂几点开门？"), "ask_policy");
    let expected = json!({ "status": "refused", "reason": "no_evidence" });
    same(&reply, &expected, "没有依据的问题应该拒答");
}

#[test]
fn only_the_workbench_window() {
    let desk = desktop();
    let main = desk.window();
    let question = json!({ "library": "travel", "question": "住宿标准" });
    let policy = json!({ "library": "travel", "document": "expense-policy", "version": 2 });
    let stray = desk.extra_window("stray");
    for (command, arguments) in [("ask_policy", question), ("read_policy", policy)] {
        succeeded(desk.call(command, arguments.clone()), command);
        let reply = invoke(&stray, command, arguments.clone()).wait(command);
        not_allowed(reply, "其他窗口", command);
        let remote = "https://example.com/";
        let reply = invoke_from(remote, &main, command, arguments).wait(command);
        not_allowed(reply, "外部网页", command);
    }
    // 后面几步才有的命令，这里只要求其他窗口调不通
    let others = [
        ("save_report", draft("其他窗口的报告")),
        ("list_reports", json!({})),
        ("install_update", json!({ "onEvent": "__CHANNEL__:1" })),
    ];
    for (command, arguments) in others {
        if let Ok(value) = invoke(&stray, command, arguments).wait(command) {
            panic!("其他窗口不该能调用 {command}\n期望：拒绝\n实际：返回 {value}");
        }
    }
    let command = "plugin:updater|check";
    not_allowed(desk.call(command, json!({})), "工作台窗口", command);

    // 按 Tauri 自己的权限检查，列出每个窗口究竟能调用什么
    let own = [
        "ask_policy",
        "read_policy",
        "list_reports",
        "save_report",
        "check_update",
        "install_update",
        "confirm_started",
        "restart_app",
    ];
    for (who, actual, expected) in [
        ("工作台窗口", &desk.allowed.main, own.to_vec()),
        ("其他窗口", &desk.allowed.stray, Vec::new()),
    ] {
        let extra: Vec<_> = actual
            .iter()
            .filter(|one| !expected.contains(&one.as_str()))
            .map(String::as_str)
            .collect();
        if !extra.is_empty() {
            panic!(
                "{who}多出了用不到的权限\n期望：只能调用{}\n实际：还能调用 {}",
                listed(&expected),
                extra.join("、")
            );
        }
        let missing: Vec<_> = expected
            .iter()
            .copied()
            .filter(|one| !actual.contains(*one))
            .collect();
        if !missing.is_empty() {
            panic!(
                "{who}少了要用的权限\n期望：能调用{}\n实际：调不了 {}",
                listed(&expected),
                missing.join("、")
            );
        }
    }
    let remote = opened_to_remote(&desk.app);
    if !remote.is_empty() {
        panic!(
            "外部网页也能调用命令\n期望：能力文件里不写 remote\n实际：{}",
            remote.join("，")
        );
    }
    sends_nothing_outside(&desk);
}

fn listed(commands: &[&str]) -> String {
    if commands.is_empty() {
        return "不了任何命令".to_owned();
    }
    format!(" {}", commands.join("、"))
}

/// CSP 不让页面运行外来的脚本，也不让它把内容发到外部网站。
fn sends_nothing_outside(desk: &Desktop) {
    let Some(csp) = desk.app.config().app.security.csp.clone() else {
        panic!("没有设置 CSP\n期望：tauri.conf.json 的 app.security.csp 有内容\n实际：null");
    };
    let rules: HashMap<String, CspDirectiveSources> = Csp::into(csp);
    let rules: BTreeMap<String, Vec<String>> = rules
        .into_iter()
        .map(|(directive, sources)| (directive, sources.into()))
        .collect();
    let Some(fallback) = rules.get("default-src") else {
        panic!(
            "CSP 缺少兜底\n期望：写了 default-src，没有列出的资源也受限制\n实际：没有 default-src"
        );
    };

    let scripts = rules.get("script-src").unwrap_or(fallback);
    let trusted = |source: &String| {
        ["'self'", "'none'"].contains(&source.as_str())
            || source.starts_with("'sha")
            || source.starts_with("'nonce-")
    };
    if !scripts.iter().any(|source| source == "'self'") || !scripts.iter().all(trusted) {
        panic!(
            "脚本来源不对\n期望：只允许应用自带的脚本，也就是 'self'\n实际：{}",
            scripts.join(" ")
        );
    }
    let connections = rules.get("connect-src").unwrap_or(fallback);
    let ipc = ["ipc:", "http://ipc.localhost"];
    if !ipc
        .iter()
        .all(|need| connections.iter().any(|one| one == need))
    {
        panic!(
            "connect-src 漏了 invoke 要用的地址\n期望：connect-src 里有 ipc: 和 http://ipc.localhost\n实际：{}",
            connections.join(" ")
        );
    }

    // 图片、框架、表单的地址都能带上内容，所以每一条指令都只能写本机的来源
    let outside = |source: &&String| {
        let local = ["data:", "blob:", "asset:", "http://asset.localhost"];
        !source.starts_with('\'')
            && !ipc.contains(&source.as_str())
            && !local.contains(&source.as_str())
    };
    for (directive, sources) in &rules {
        if let Some(source) = sources.iter().find(outside) {
            panic!(
                "页面能向外部发请求\n期望：每条指令都只写应用自己的来源\n实际：{directive} 放行了 {source}"
            );
        }
    }
    if !rules.contains_key("form-action") {
        panic!(
            "页面能把表单提交到外部网站\n期望：写上 form-action 'none'，default-src 管不到它\n实际：没有 form-action"
        );
    }
}

// ---------- 报告 ----------

fn titles(saved: &Value) -> Value {
    let reports = saved["reports"].as_array().cloned().unwrap_or_default();
    reports
        .iter()
        .map(|report| report["title"].clone())
        .collect()
}

#[test]
fn lists_old_and_damaged_reports() {
    let desk = desktop();
    let empty = json!({ "reports": [], "damaged": 0 });
    let saved = succeeded(desk.call("list_reports", json!({})), "list_reports");
    same(&saved, &empty, "还没有保存过报告");

    let current = json!({
        "id": "0000000000200-a", "title": "新的", "body": "650 元", "savedAt": 200,
        "sources": ["差旅与报销 · 第 2 版"],
    });
    desk.put("0000000000200-a.json", current.to_string().as_bytes());
    let early = json!({ "id": "0000000000100-a", "title": "早期的", "body": "500 元" });
    desk.put("0000000000100-a.json", early.to_string().as_bytes());
    desk.put(
        "0000000000150-a.json",
        "{\"id\":\"0000000000150-a\",\"ti".as_bytes(),
    );
    desk.put("0000000000160-a.json", b"");
    desk.put("0000000000170-a.tmp", b"{\"id\":");

    let expected = json!({
        "reports": [
            {
                "id": "0000000000100-a", "title": "早期的", "body": "500 元",
                "savedAt": 0, "sources": [],
            },
            current,
        ],
        "damaged": 2,
    });
    for time in ["第一次", "第二次"] {
        let saved = succeeded(desk.call("list_reports", json!({})), "list_reports");
        same(&saved, &expected, &format!("{time}列出的结果不对"));
    }
    let files = desk.files();
    let json: Vec<_> = files
        .iter()
        .filter(|name| name.ends_with(".json"))
        .collect();
    if json.len() != 2 || files.len() != 5 {
        panic!(
            "损坏的文件没有处理好\n期望：换个扩展名留在原处，不再当成报告，也不删掉\n实际：{}",
            files.join("、")
        );
    }
}

#[test]
fn user_confirms_in_system_dialog() {
    let desk = desktop();
    let rejects = |what: &str, draft: Value| {
        let pending = invoke(&desk.window(), "save_report", json!({ "draft": draft }));
        match desk.dialog_or_reply(&pending) {
            Err(reply) => refused(reply, "invalid_report", what),
            Ok(_) => panic!(
                "{what}，还是弹出了确认框\n期望：返回 invalid_report，不去问用户\n实际：调用了 system.confirm"
            ),
        }
    };
    let bad = [
        ("标题是空白", json!({ "title": " ", "body": "正文" })),
        (
            "标题有 101 个字",
            json!({ "title": "长".repeat(101), "body": "正文" }),
        ),
        (
            "标题有两行",
            json!({ "title": "核对\n第二行", "body": "正文" }),
        ),
        (
            "正文有 501 个字",
            json!({ "title": "核对", "body": "长".repeat(501) }),
        ),
        (
            "正文有 13 行",
            json!({ "title": "核对", "body": vec!["行"; 13].join("\n") }),
        ),
        (
            "依据有 6 条",
            json!({ "title": "核对", "body": "正文", "sources": vec!["依据"; 6] }),
        ),
    ];
    for (what, draft) in bad {
        rejects(what, draft);
    }
    // 前四个显示时会换行，最后一个会颠倒显示顺序
    for letter in ['\u{2028}', '\u{2029}', '\u{c}', '\u{85}', '\u{202e}'] {
        let text = |count| format!("核对{}结尾", letter.to_string().repeat(count));
        for (place, draft) in [
            ("标题", json!({ "title": text(90), "body": "正文" })),
            ("正文", json!({ "title": "核对", "body": text(400) })),
            (
                "依据",
                json!({ "title": "核对", "body": "正文", "sources": [text(40)] }),
            ),
        ] {
            rejects(&format!("{place}里有 U+{:04X}", letter as u32), draft);
        }
    }
    desk.no_dialog("内容不合规矩时");

    let pending = invoke(&desk.window(), "save_report", draft("  上海差旅核对  "));
    let shown = desk.dialog();
    same(
        &json!(shown.title),
        &json!("上海差旅核对"),
        "确认框里的标题不对",
    );
    if !desk.files().is_empty() {
        panic!(
            "用户还没确认就写了文件\n期望：确认以后才写\n实际：{}",
            desk.files().join("、")
        );
    }
    desk.answer(false);
    refused(pending.wait("保存报告"), "declined", "用户点了取消");
    if !desk.files().is_empty() {
        panic!(
            "用户点了取消，还是写了文件\n期望：什么都不写\n实际：{}",
            desk.files().join("、")
        );
    }

    let receipt = succeeded(desk.save("上海差旅核对"), "用户点了保存，save_report ");
    let report = &receipt["report"];
    same(&report["title"], &json!("上海差旅核对"), "返回的报告不对");
    same(
        &report["sources"],
        &json!(["差旅与报销 · 第 2 版"]),
        "报告没有带上依据",
    );
    let saved = succeeded(desk.call("list_reports", json!({})), "list_reports");
    same(
        &saved["reports"],
        &json!([report]),
        "列表里应该正好有刚保存的报告",
    );
}

/// 只看三项内容，不管编号和时间。
fn content(draft: &ReportDraft) -> Value {
    json!({ "title": draft.title, "body": draft.body, "sources": draft.sources })
}

#[test]
fn saves_what_was_shown() {
    // 刚好放得下的一份：500 个字、12 行、5 条依据，每一段都不重样
    let mut lines: Vec<String> = (1..=12).map(|line| format!("第 {line} 行：")).collect();
    let missing = 500 - lines.join("\n").chars().count();
    for (index, letter) in ('一'..='龥').take(missing).enumerate() {
        lines[index % 12].push(letter);
    }
    let sources: Vec<String> = (1..=5).map(|one| format!("制度 · 第 {one} 版")).collect();
    let sent = json!({ "title": "刚好放得下", "body": lines.join("\n"), "sources": sources });

    let desk = desktop();
    let pending = invoke(&desk.window(), "save_report", json!({ "draft": sent }));
    let shown = desk.dialog_or_reply(&pending).unwrap_or_else(|reply| {
        succeeded(reply, "500 个字、12 行、5 条依据的报告");
        panic!(
            "没有请用户确认就保存了\n期望：保存之前调用 system.confirm(&draft)\n实际：命令直接成功"
        )
    });
    same(
        &content(&shown),
        &sent,
        "拿去问用户的内容，和页面交来的不一样",
    );
    let text = question(&shown);
    let parts = [&shown.title, &shown.body]
        .into_iter()
        .chain(&shown.sources);
    for part in parts {
        if !text.contains(part.as_str()) {
            panic!(
                "确认框里没有把报告写全，用户看不到自己在批准什么\n期望：标题、正文和每条依据都原样写出来\n实际：正文 {} 个字，框里一共只有 {} 个字，少了「{}」",
                shown.body.chars().count(),
                text.chars().count(),
                part.lines().last().unwrap_or_default()
            );
        }
    }
    desk.answer(true);
    succeeded(pending.wait("保存报告"), "用户点了保存，save_report ");
    let saved: Vec<_> = desk
        .files()
        .iter()
        .map(|name| fs::read(desk.folder.join(name)).unwrap())
        .collect();
    let saved: Value = saved
        .first()
        .and_then(|bytes| serde_json::from_slice(bytes).ok())
        .unwrap_or(Value::Null);
    let saved = json!({
        "title": saved["title"], "body": saved["body"], "sources": saved["sources"],
    });
    same(
        &saved,
        &content(&shown),
        "存进磁盘的内容，和确认框里问的不是同一份",
    );
}

#[test]
fn one_report_at_a_time() {
    let desk = desktop();
    let first = invoke(&desk.window(), "save_report", draft("第一份"));
    desk.dialog();
    let reply = desk.call("save_report", draft("第二份"));
    refused(reply, "busy", "第一份还在等确认");
    desk.no_dialog("第一份还在等确认时");
    desk.answer(true);
    succeeded(first.wait("第一份"), "第一份报告");

    // 取消、保存成功以后都要放开
    let cancelled = invoke(&desk.window(), "save_report", draft("取消的"));
    desk.dialog();
    desk.answer(false);
    refused(cancelled.wait("取消的报告"), "declined", "用户点了取消");
    succeeded(desk.save("第三份"), "前一份处理完以后，下一份报告");
    let saved = succeeded(desk.call("list_reports", json!({})), "list_reports");
    same(
        &titles(&saved),
        &json!(["第一份", "第三份"]),
        "保存下来的报告不对",
    );
}

#[test]
fn slow_disk_blocks_nothing() {
    let desk = desktop();
    succeeded(desk.save("早先的报告"), "save_report");
    desk.disk.set(DiskMode::Stuck);

    // 判题所在的线程相当于主线程，命令应该马上把它还回来
    let start = |command: &str, arguments: Value| {
        let begin = Instant::now();
        let pending = invoke_here(&desk.window(), command, arguments);
        if begin.elapsed() >= LIMIT {
            panic!(
                "{command} 占住了主线程\n期望：马上返回，读写在别的线程上等\n实际：卡了 {LIMIT:?}"
            );
        }
        pending
    };
    let off_workers = |occupied: bool, command: &str, waited: &str| {
        if occupied {
            panic!(
                "{command} 占住了运行异步任务的线程，几次这样的调用就能让所有异步命令停住\n期望：等用户回答和读写磁盘都放进 spawn_blocking\n实际：在异步任务的线程上等{waited}"
            );
        }
    };
    let saving = start("save_report", draft("很慢的报告"));
    desk.dialog();
    off_workers(desk.system.on_worker(), "save_report", "用户回答");
    desk.answer(true);
    desk.disk.wait_for(1, "保存报告");
    off_workers(desk.disk.on_worker(), "save_report", "写盘");
    let listing = start("list_reports", json!({}));
    desk.disk.wait_for(2, "列出报告");
    off_workers(desk.disk.on_worker(), "list_reports", "读盘");
    let reply = ask(&desk, "travel", "住宿标准");
    succeeded(reply, "写盘很慢时，ask_policy ");

    // 正式文件只能是完整的，写了一半的内容在别的名字下面
    let whole = desk
        .files()
        .iter()
        .filter(|name| name.ends_with(".json"))
        .count();
    if whole != 1 {
        panic!(
            "写了一半的报告已经用上了正式文件名\n期望：写完整以后才出现 .json\n实际：{}",
            desk.files().join("、")
        );
    }
    desk.disk.set(DiskMode::Normal);
    succeeded(saving.wait("保存报告"), "磁盘恢复以后，save_report ");
    succeeded(listing.wait("列出报告"), "磁盘恢复以后，list_reports ");
    let saved = succeeded(desk.call("list_reports", json!({})), "list_reports");
    let expected = json!(["早先的报告", "很慢的报告"]);
    same(&titles(&saved), &expected, "磁盘恢复以后，列表不对");
    same(
        &saved["damaged"],
        &json!(0),
        "写到一半时列出报告，把它当成了坏文件",
    );
}

#[test]
fn failed_write_can_be_retried() {
    let desk = desktop();
    desk.disk.set(DiskMode::Full);
    refused(desk.save("差旅核对"), "storage", "磁盘写到一半满了");
    if !desk.files().is_empty() {
        panic!(
            "写失败以后留下了文件\n期望：清理干净\n实际：{}",
            desk.files().join("、")
        );
    }
    if !desk.system.notices().is_empty() {
        panic!("没有保存成功，却通知了用户\n期望：不发通知\n实际：发了通知");
    }
    desk.disk.set(DiskMode::Normal);
    succeeded(desk.save("差旅核对"), "再保存一次，save_report ");
    let saved = succeeded(desk.call("list_reports", json!({})), "list_reports");
    same(&titles(&saved), &json!(["差旅核对"]), "重试以后的列表不对");
}

#[test]
fn notifies_after_saving() {
    let desk = desktop();
    let receipt = succeeded(desk.save("第一份"), "save_report");
    same(
        &receipt["notified"],
        &json!(true),
        "通知发出去了，notified 应该是 true",
    );
    desk.system.mute();
    let receipt = succeeded(desk.save("第二份"), "通知发不出去时，save_report ");
    same(
        &receipt["notified"],
        &json!(false),
        "通知没有发出去，notified 应该是 false",
    );
    let notices = desk.system.notices();
    if notices.len() != 2 || notices.iter().any(|(_, there)| !there) {
        panic!("通知的时机不对\n期望：每份报告通知一次，通知时文件已经在磁盘上\n实际：{notices:?}");
    }
}

// ---------- 更新 ----------

#[test]
fn updates_through_own_commands() {
    let desk = desktop();
    let check = || succeeded(desk.call("check_update", json!({})), "check_update");
    desk.feed.publish(Some(release("1.2.0-beta.1")));
    same(&check(), &Value::Null, "不该提示预发布版 1.2.0-beta.1");
    desk.feed.publish(Some(release("1.1.0")));
    same(&check()["version"], &json!("1.1.0"), "应该能看到 1.1.0");

    let install = || desk.call("install_update", json!({ "onEvent": "__CHANNEL__:1" }));
    desk.feed.hold();
    refused(install(), "download_failed", "更新包下到一半停住");
    desk.feed.resume();
    succeeded(install(), "更新服务恢复以后，install_update ");
    if desk.site.installed() != [package()] {
        panic!(
            "更新没有装好\n期望：用下载到的包安装一次\n实际：安装了 {} 次",
            desk.site.installed().len()
        );
    }
    let last = desk.messages().pop().unwrap_or(Value::Null);
    same(&last["type"], &json!("installed"), "最后一条进度消息不对");
    succeeded(desk.call("confirm_started", json!({})), "confirm_started");

    let mut changed = release("1.2.0");
    changed.package.push(0);
    desk.feed.publish(Some(changed));
    check();
    refused(install(), "untrusted", "更新包被改过");
    restarts(&desk.window());
}

#[test]
fn waits_for_the_report() {
    let desk = desktop();
    desk.feed.publish(Some(release("1.1.0")));
    succeeded(desk.call("check_update", json!({})), "check_update");
    let saving = invoke(&desk.window(), "save_report", draft("还没确认的报告"));
    desk.dialog();

    let install = || desk.call("install_update", json!({ "onEvent": "__CHANNEL__:1" }));
    refused(install(), "busy", "报告还在等确认，install_update ");
    if !desk.site.installed().is_empty() {
        panic!(
            "报告还在等确认，就替换了程序\n期望：不调用 install。Windows 上安装会直接退出应用\n实际：装上了更新"
        );
    }
    let reply = desk.call("restart_app", json!({}));
    refused(reply, "busy", "报告还在等确认，restart_app ");

    desk.answer(true);
    succeeded(saving.wait("保存报告"), "save_report");
    succeeded(install(), "报告处理完以后，install_update ");
    restarts(&desk.window());
}
