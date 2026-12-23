mod harness;

use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread;
use std::time::Duration;

use harness::*;
use semver::Version;
use serde_json::{Value, json};
use tauri::utils::config::{Csp, CspDirectiveSources};
use travel_notes::guard::Start;
use travel_notes::{Limits, links};

fn version(text: &str) -> Version {
    text.parse().unwrap()
}

#[track_caller]
fn unreadable(reply: Reply, who: &str, what: &str) {
    if let Ok(value) = reply {
        panic!("{who}读到了{what}\n期望：拒绝读取\n实际：得到 {value}");
    }
}

// ---------- 权限 ----------

#[test]
fn main_reads_notes_only() {
    let desk = desktop();
    let main = desk.window("main");
    let trip = desk.put("notes/trip.txt", "住宿 620 元");
    let read = succeeded(read_file(&main, &trip), "主窗口读取 notes/trip.txt");
    same(&read, &json!("住宿 620 元"), "读到的笔记不对");

    let salary = desk.put("notes/salary.txt", "工资");
    unreadable(
        read_file(&main, &salary),
        "主窗口",
        " deny 列出的 notes/salary.txt",
    );
    let elsewhere = [
        (
            "notes/private/plan.txt",
            "子目录里的 notes/private/plan.txt",
        ),
        ("notes/trip.md", "不是 .txt 的 notes/trip.md"),
        ("update.json", "应用数据目录里的 update.json"),
        ("other.txt", "应用数据目录里的 other.txt"),
    ];
    for (path, name) in elsewhere {
        let file = desk.put(path, "不该给页面看");
        unreadable(read_file(&main, &file), "主窗口", name);
    }
    let outside = desk.data.with_file_name("outside.txt");
    fs::write(&outside, "别的应用的文件").unwrap();
    let reply = read_file(&main, &outside);
    let _ = fs::remove_file(&outside);
    unreadable(reply, "主窗口", "应用数据目录以外的文件");

    let list = |path: &Path| {
        let arguments = json!({ "path": path });
        invoke(&main, "plugin:fs|read_dir", arguments).wait("列出目录")
    };
    succeeded(list(&desk.data.join("notes")), "主窗口列出 notes 目录");
    for (path, name) in [
        (desk.data.clone(), "整个应用数据目录"),
        (desk.data.join("notes/private"), "子目录 notes/private"),
    ] {
        unreadable(list(&path), "主窗口", name);
    }

    for command in ["write_text_file", "write_file", "remove"] {
        let command = format!("plugin:fs|{command}");
        let reply = invoke(&main, &command, json!({ "path": trip })).wait(&command);
        not_allowed(reply, "主窗口", &command);
    }
}

#[test]
fn least_privilege() {
    let desk = desktop();
    let (main, viewer) = (desk.window("main"), desk.window("viewer"));
    let trip = desk.put("notes/trip.txt", "住宿 620 元");
    let salary = desk.put("notes/salary.txt", "工资");
    let note = json!({ "name": "trip", "text": "改掉" });

    let read = succeeded(read_file(&viewer, &trip), "查看窗口读取 notes/trip.txt");
    same(&read, &json!("住宿 620 元"), "查看窗口读到的笔记不对");
    unreadable(read_file(&viewer, &salary), "查看窗口", " notes/salary.txt");

    let stray = desk.extra_window("stray");
    not_allowed(
        read_file(&stray, &trip),
        "没有配置的窗口",
        "plugin:fs|read_text_file",
    );
    let commands = [
        ("save_note", note.clone()),
        ("take_requested_note", json!({})),
        ("check_update", json!({})),
        ("install_update", json!({ "onEvent": "__CHANNEL__:1" })),
        ("confirm_started", json!({})),
    ];
    for (command, arguments) in commands {
        for (window, who) in [(&viewer, "查看窗口"), (&stray, "没有配置的窗口")] {
            let reply = invoke(window, command, arguments.clone()).wait(command);
            not_allowed(reply, who, command);
        }
        let remote = "https://example.com/";
        let reply = invoke_from(remote, &main, command, arguments).wait(command);
        not_allowed(reply, "主窗口打开的外部网页", command);
    }
    for (window, who) in [(&main, "主窗口"), (&viewer, "查看窗口")] {
        let command = "plugin:updater|check";
        let reply = invoke(window, command, json!({})).wait(command);
        not_allowed(reply, who, command);
    }

    let listening = ["plugin:event|listen", "plugin:event|unlisten"];
    let reading = ["plugin:fs|read_text_file"];
    let own = [
        "save_note",
        "take_requested_note",
        "check_update",
        "install_update",
        "confirm_started",
        "restart_app",
    ];
    let folder = ["plugin:fs|read_dir"];
    let for_main = [&listening[..], &reading, &folder, &own].concat();
    let for_viewer = [&listening[..], &reading].concat();
    for (who, actual, expected) in [
        ("主窗口", &desk.allowed.main, for_main),
        ("查看窗口", &desk.allowed.viewer, for_viewer),
        ("没有配置的窗口", &desk.allowed.stray, Vec::new()),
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
}

fn listed(commands: &[&str]) -> String {
    if commands.is_empty() {
        return "不了任何命令".to_owned();
    }
    format!(" {}", commands.join("、"))
}

#[test]
fn content_security_policy() {
    let desk = desktop();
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

// ---------- 页面和链接送来的内容 ----------

fn files_in(folder: &Path) -> Vec<String> {
    let mut found = Vec::new();
    let mut folders = vec![folder.to_owned()];
    while let Some(folder) = folders.pop() {
        for entry in fs::read_dir(folder).into_iter().flatten().flatten() {
            if entry.path().is_dir() {
                folders.push(entry.path());
            } else {
                found.push(entry.path().display().to_string());
            }
        }
    }
    found.sort();
    found
}

#[test]
fn save_note_checks_input() {
    let desk = desktop();
    let main = desk.window("main");
    let save = |name: &str, text: &str| {
        invoke(&main, "save_note", json!({ "name": name, "text": text })).wait("保存笔记")
    };
    // 往上一层都算进来，写到 notes 外面也看得见
    let around = desk.data.parent().unwrap().to_owned();
    let before = files_in(&around);
    let long = "a".repeat(41);
    let bad = [
        "",
        "../trip",
        "a/b",
        "a\\b",
        "/etc/hosts",
        "C:trip",
        "trip.txt",
        ".trip",
        "Trip",
        "差旅",
        "trip\n",
        "trip\0",
        "con",
        "nul",
        "com1",
        &long,
    ];
    for name in bad {
        refused(
            save(name, "内容"),
            "invalid_name",
            &format!("名称是 {name:?}"),
        );
    }
    refused(
        save("trip", &"差".repeat(22_000)),
        "too_large",
        "内容超过 64 KiB",
    );
    let after = files_in(&around);
    if before != after {
        panic!(
            "被拒绝的保存留下了文件\n期望：什么都不写\n实际：{}",
            after.join("、")
        );
    }

    let saved = desk.events("note-saved");
    let full = "a".repeat(64 * 1024);
    for text in ["第一稿", "第二稿", &full] {
        succeeded(save("shanghai-2026", text), "保存 shanghai-2026");
        let written = fs::read_to_string(desk.data.join("notes/shanghai-2026.txt"));
        if written.as_deref().ok() != Some(text) {
            panic!(
                "笔记没有写对\n期望：notes/shanghai-2026.txt 是刚保存的内容\n实际：{written:.80?}"
            );
        }
        let event = saved.recv_timeout(LIMIT).unwrap_or(Value::Null);
        same(&event, &json!("shanghai-2026"), "note-saved 事件的内容不对");
    }
    let left = files_in(&desk.data.join("notes"));
    if left.len() != 1 {
        panic!(
            "notes 里多出了文件\n期望：只有 shanghai-2026.txt\n实际：{}",
            left.join("、")
        );
    }

    let blocked = desktop();
    blocked.put("notes", "这里已经有一个叫 notes 的文件");
    let arguments = json!({ "name": "trip", "text": "内容" });
    let reply = invoke(&blocked.window("main"), "save_note", arguments).wait("保存笔记");
    refused(reply, "save_failed", "磁盘写不进去");
}

#[test]
fn save_note_is_whole() {
    let desk = desktop();
    let main = desk.window("main");
    let save = |text: &str| invoke(&main, "save_note", json!({ "name": "trip", "text": text }));
    succeeded(save("第一稿").wait_off_main("save_note "), "保存 trip");

    // 硬链接和原来的文件是同一份：直接往里写，这边也跟着变；换上新文件，这边还是旧的
    let file = desk.data.join("notes/trip.txt");
    let opened = desk.data.join("opened.txt");
    fs::hard_link(&file, &opened).unwrap();
    succeeded(save("第二稿").wait("save_note "), "再次保存 trip");
    if fs::read_to_string(&opened).unwrap() != "第一稿" {
        panic!(
            "直接往正式文件里写，写到一半时别人会读到半篇\n期望：先写好另一个文件，再改名换上去\n实际：原来的文件被就地改掉了"
        );
    }

    let drafts: Vec<String> = ["甲", "乙", "丙", "丁"]
        .iter()
        .enumerate()
        .map(|(number, word)| word.repeat(20_000 - number * 4_000))
        .collect();
    let whole = |when: &str| {
        let text = fs::read_to_string(&file).unwrap_or_else(|error| error.to_string());
        if text != "第二稿" && !drafts.contains(&text) {
            let head: String = text.chars().take(8).collect();
            panic!(
                "{when}，读到的不是完整的一篇\n期望：某一次保存的全部内容\n实际：{} 字节，开头是 {head}",
                text.len()
            );
        }
    };
    let saving = AtomicBool::new(true);
    thread::scope(|scope| {
        let reader = scope.spawn(|| {
            while saving.load(Ordering::SeqCst) {
                whole("几次保存同时进行");
                thread::sleep(Duration::from_millis(1));
            }
        });
        let saved: Result<(), String> = (0..30).try_for_each(|_| {
            let together: Vec<_> = drafts.iter().map(|text| save(text)).collect();
            for one in together {
                one.wait("save_note ").map_err(|error| shown(&error))?;
            }
            Ok(())
        });
        saving.store(false, Ordering::SeqCst);
        if let Err(crash) = reader.join() {
            std::panic::resume_unwind(crash);
        }
        if let Err(error) = saved {
            panic!(
                "同时保存同一篇，有的失败了\n期望：4 次保存都成功，留下其中一次的内容\n实际：{error}"
            );
        }
    });
    whole("全部保存完");
}

#[test]
fn links_are_untrusted() {
    let desk = desktop();
    let main = desk.window("main");
    let requested = desk.events("note-requested");
    let open = |link: &str| {
        links::open(desk.handle(), &["travel-notes".into(), link.into()]);
    };
    let take = || {
        let reply = invoke(&main, "take_requested_note", json!({})).wait("取要打开的笔记");
        succeeded(reply, "take_requested_note")
    };

    let bad = [
        "travel-notes",
        "travel-notes://open/",
        "travel-notes://open/Trip",
        "travel-notes://open/trip/more",
        "travel-notes://open/%2e%2e%2fsecret",
        "travel-notes://open/trip?then=delete",
        "travel-notes://delete/trip",
        "other-app://open/trip",
        "https://open/trip",
    ];
    for link in bad {
        open(link);
        same(&take(), &Value::Null, &format!("{link} 应该被忽略"));
    }
    if requested.recv_timeout(QUIET).is_ok() {
        panic!("不认识的链接也通知了页面\n期望：忽略，不发 note-requested\n实际：收到了事件");
    }

    open("travel-notes://open/shanghai-trip");
    let Ok(event) = requested.recv_timeout(LIMIT) else {
        panic!("页面没有收到通知\n期望：发出 note-requested\n实际：等了 {LIMIT:?} 没有事件");
    };
    if event.to_string().contains("shanghai-trip") {
        panic!(
            "笔记名跟着事件发了出去，每个窗口都能听到\n期望：事件只作提醒，名称由 take_requested_note 交出\n实际：note-requested 带着 {event}"
        );
    }
    open("travel-notes://open/..%2fsecret");
    same(&take(), &json!("shanghai-trip"), "取到的笔记名不对");
    same(&take(), &Value::Null, "同一个链接只能取一次");
}

// ---------- 更新 ----------

#[test]
fn only_newer_stable() {
    let desk = desktop();
    desk.feed.publish(Some(release("1.1.0")));
    let found = succeeded(desk.check(), "check_update");
    same(
        &found,
        &json!({ "version": "1.1.0", "notes": "修正保存" }),
        "1.0.0 应该能看到 1.1.0",
    );
    for other in ["1.0.0", "0.9.9", "1.1.0-beta.1", "1.0.0+rebuild.7"] {
        desk.feed.publish(Some(release(other)));
        let found = succeeded(desk.check(), "check_update");
        same(&found, &Value::Null, &format!("1.0.0 不该提示 {other}"));
    }
    refused(
        desk.start_install(1).wait("安装更新"),
        "no_update",
        "没有找到更新就安装",
    );
    desk.feed.publish(None);
    refused(desk.check(), "check_failed", "更新服务出故障");
}

#[test]
fn install_with_progress() {
    let desk = desktop();
    desk.feed.publish(Some(release("1.1.0")));
    succeeded(desk.check(), "check_update");
    desk.feed.hold();
    let first = desk.start_install(7);
    let (channel, mut message) = desk.message("第一条下载进度");
    if channel != 7 {
        panic!("进度发错了通道\n期望：发到页面传来的 onEvent\n实际：发到了第 {channel} 号 Channel");
    }
    refused(
        desk.start_install(8).wait("第二次点安装"),
        "busy",
        "安装还没有结束",
    );
    desk.feed.resume();

    let total = package().len();
    let mut received = 0;
    while message["type"] == "downloading" {
        let now = message["received"].as_u64().unwrap_or(0) as usize;
        if now <= received || now > total || message["total"] != total {
            panic!(
                "下载进度不对\n期望：received 逐次增加到 {total}，total 是 {total}\n实际：上一条 {received}，这一条 {message}"
            );
        }
        received = now;
        message = desk.message("下一条下载进度，或者 verified").1;
    }
    if received != total {
        panic!("进度没有走完\n期望：最后一条 received 是 {total}\n实际：{received}");
    }
    same(
        &message,
        &json!({ "type": "verified" }),
        "下载完应该报告签名核对通过",
    );
    let (_, message) = desk.message("installed");
    let installed = json!({ "type": "installed", "version": "1.1.0" });
    same(&message, &installed, "最后应该报告装好的版本");
    succeeded(first.wait("安装更新"), "install_update");

    let steps = desk.site.take_steps();
    if steps != [Step::BackUp, Step::Install(package())] {
        let names: Vec<_> = steps
            .iter()
            .map(|step| match step {
                Step::BackUp => "back_up".to_owned(),
                Step::Install(bytes) => format!("install（{} 字节）", bytes.len()),
            })
            .collect();
        panic!(
            "安装的步骤不对\n期望：先 back_up，再用下载到的 {total} 字节 install 一次\n实际：{}",
            names.join("、")
        );
    }
    if desk.site.on_worker() {
        panic!(
            "复制和替换程序时，占住了一个异步工作线程\n期望：放进 spawn_blocking\n实际：back_up 或 install 直接在异步命令里执行"
        );
    }
    restarts(&desk.window("main"));
}

#[test]
fn untrusted_package() {
    let desk = desktop();
    if !desk.dangerous.is_empty() {
        panic!(
            "正式配置里关掉了更新的传输保护\n期望：plugins.updater 里没有打开 dangerous 开头的设置\n实际：打开了 {}",
            desk.dangerous.join("、")
        );
    }
    let mut changed = package();
    *changed.last_mut().unwrap() ^= 1;
    let cases = [
        (
            "包的最后一个字节被改过",
            Release {
                package: changed,
                ..release("1.1.0")
            },
        ),
        (
            "包由另一把密钥签名",
            Release {
                signature: signature("otherKey110"),
                ..release("1.1.0")
            },
        ),
        (
            "1.0.5 的包冒充 1.1.0",
            Release {
                package: older_package(),
                signature: signature("older105"),
                ..release("1.1.0")
            },
        ),
        (
            "早期的包冒充 1.1.0，签名里没有版本号",
            Release {
                package: older_package(),
                signature: signature("olderWithoutVersion"),
                ..release("1.1.0")
            },
        ),
    ];
    for (what, release) in cases {
        desk.feed.publish(Some(release));
        succeeded(desk.check(), "check_update");
        let reply = desk.start_install(1).wait("安装更新");
        refused(reply, "untrusted", what);
        if desk.site.installs() > 0 {
            panic!("{what}，还是装了\n期望：不调用 install\n实际：调用了 install");
        }
        let messages = desk.messages();
        let wrong = |message: &&Value| message["type"] != "downloading";
        if let Some(message) = messages.iter().find(wrong) {
            panic!("{what}，页面却收到了 {message}\n期望：只有下载进度\n实际：报告了后面的步骤");
        }
    }
}

#[test]
fn failure_keeps_old_version() {
    let desk = desktop();
    desk.feed.publish(Some(release("1.1.0")));
    succeeded(desk.check(), "check_update");
    desk.feed.cut_downloads(true);
    let reply = desk.start_install(1).wait("安装更新");
    refused(reply, "download_failed", "下载到一半断开");
    desk.feed.cut_downloads(false);

    desk.site.break_install(true);
    let reply = desk.start_install(1).wait("安装更新");
    refused(reply, "install_failed", "替换程序文件失败");
    for _ in 0..3 {
        if desk.guard().on_start(&version("1.0.0")).unwrap() != Start::Normal {
            panic!("没有装上新版，旧版却要退回\n期望：旧版照常启动\n实际：on_start 返回 RollBack");
        }
    }

    desk.site.break_install(false);
    desk.messages();
    let reply = desk.start_install(1).wait("再试一次安装");
    succeeded(reply, "不重新检查，直接再试一次 install_update ");
    if desk.site.installs() != 1 {
        panic!(
            "再试一次以后没有装上\n期望：install 成功一次\n实际：成功 {} 次",
            desk.site.installs()
        );
    }
}

#[test]
fn update_has_limits() {
    let short = Duration::from_secs(1);
    let prepare = |limits: Limits| {
        let desk = desktop_with(limits);
        desk.feed.publish(Some(release("1.1.0")));
        desk
    };

    let desk = prepare(Limits {
        check: short,
        ..patient()
    });
    desk.feed.keep_silent(true);
    refused(
        desk.check(),
        "check_failed",
        "更新服务接了连接，一直不回应，limits.check 早就过了",
    );

    let desk = prepare(Limits {
        idle: short,
        ..patient()
    });
    succeeded(desk.check(), "check_update");
    desk.feed.hold();
    let reply = desk
        .start_install(1)
        .wait("下载到一半没有动静时，install_update ");
    refused(
        reply,
        "download_failed",
        "下载到一半没有动静，limits.idle 早就过了",
    );
    desk.feed.resume();
    let reply = desk.start_install(1).wait("再试一次安装");
    succeeded(reply, "更新服务恢复以后，再试一次 install_update ");

    let desk = prepare(Limits {
        download: short,
        ..patient()
    });
    succeeded(desk.check(), "check_update");
    desk.feed.drip(true);
    let reply = desk
        .start_install(1)
        .wait("一次只来一个字节时，install_update ");
    refused(
        reply,
        "download_failed",
        "一次只来一个字节，limits.download 早就过了",
    );

    let desk = prepare(Limits {
        package: 1000,
        ..patient()
    });
    succeeded(desk.check(), "check_update");
    // 服务不说明有多大，也不会自己停下，只能靠收到多少来判断
    desk.feed.hide_size();
    desk.feed.hold();
    let reply = desk
        .start_install(1)
        .wait("更新包超过 limits.package 时，install_update ");
    refused(reply, "untrusted", "更新包超过 limits.package");
    if desk.site.installs() > 0 {
        panic!("更新包超过上限，还是装了\n期望：不调用 install\n实际：调用了 install");
    }
}

#[test]
fn roll_back_broken_version() {
    let install = || {
        let desk = desktop();
        desk.feed.publish(Some(release("1.1.0")));
        succeeded(desk.check(), "check_update");
        succeeded(desk.start_install(1).wait("安装更新"), "install_update");
        if !desk.site.recorded().contains("1.1.0") {
            panic!(
                "替换程序的时候，还没有记下要观察的版本\n期望：先 guard.expect，再 site.install。Windows 上安装会直接退出应用，后面的代码没有机会执行\n实际：调用 install 时，启动记录里没有 1.1.0"
            );
        }
        desk
    };
    let start = |desk: &Desktop, running: &str, expected: Start, when: &str| {
        let decided = desk.guard().on_start(&version(running)).unwrap();
        if decided != expected {
            panic!("{when}的决定不对\n期望：{expected:?}\n实际：{decided:?}");
        }
    };

    let broken = install();
    start(&broken, "1.1.0", Start::Normal, "1.1.0 第一次启动");
    start(&broken, "1.1.0", Start::Normal, "1.1.0 第二次启动");
    start(
        &broken,
        "1.1.0",
        Start::RollBack,
        "两次都没有确认，1.1.0 第三次启动",
    );
    start(&broken, "1.0.0", Start::Normal, "退回以后 1.0.0 启动");
    let found = succeeded(broken.check(), "check_update");
    same(&found, &Value::Null, "退回过的 1.1.0 不该再提示");
    broken.feed.publish(Some(release("1.1.1")));
    let found = succeeded(broken.check(), "check_update");
    same(
        &found["version"],
        &json!("1.1.1"),
        "修好的 1.1.1 应该照常提示",
    );

    let healthy = install();
    start(&healthy, "1.1.0", Start::Normal, "1.1.0 第一次启动");
    let reply = invoke(&healthy.window("main"), "confirm_started", json!({})).wait("确认启动");
    succeeded(reply, "confirm_started");
    for _ in 0..3 {
        start(&healthy, "1.1.0", Start::Normal, "确认过以后，1.1.0 启动");
    }
}
