use std::{
    cell::Cell,
    fmt::Debug,
    fs,
    path::{Path, PathBuf},
    rc::Rc,
    sync::atomic::{AtomicUsize, Ordering},
    time::{SystemTime, UNIX_EPOCH},
};

use workbench_desktop_core::{
    Answer, Desktop, Error, FileStore, Notice, Notifier, Report, ReportDraft, ask_policy,
    read_policy,
};

struct Scratch(PathBuf);
static SEQ: AtomicUsize = AtomicUsize::new(0);

impl Scratch {
    fn new() -> Self {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos();
        let path = std::env::temp_dir().join(format!(
            "mll-desktop-grade-{}-{}-{nonce}",
            std::process::id(),
            SEQ.fetch_add(1, Ordering::Relaxed)
        ));
        ok(fs::create_dir(&path), "创建判题用临时目录");
        Self(path)
    }

    fn reports(&self) -> PathBuf {
        self.0.join("reports")
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn ok<T, E: Debug>(result: Result<T, E>, step: &str) -> T {
    result.unwrap_or_else(|error| {
        panic!("{step}\n期望：操作成功\n实际：{error:?}");
    })
}

fn differs<T: Debug + PartialEq>(actual: T, expected: T, step: &str) {
    if actual != expected {
        panic!("{step}\n期望：{expected:?}\n实际：{actual:?}");
    }
}

struct Silent;
impl Notifier for Silent {
    fn report_saved(&self) -> Notice {
        Notice::Unavailable
    }
}

fn draft(title: &str, body: &str) -> ReportDraft {
    ReportDraft {
        title: title.into(),
        body: body.into(),
    }
}

fn workbench(path: PathBuf) -> Desktop<Silent> {
    Desktop::new(FileStore::new(path), Silent)
}

#[test]
fn keeps_library_document_and_version() {
    for (library, version, amount) in [
        ("travel", 1, "500"),
        ("travel", 2, "650"),
        ("finance", 1, "450"),
    ] {
        let row = ok(
            read_policy(library, "expense-policy", version),
            "读取指定库中的指定版本",
        );
        differs(
            (row.library, row.doc_id, row.version),
            (library, "expense-policy", version),
            "核对返回的三段制度身份",
        );
        differs(
            row.markdown.contains(amount),
            true,
            "读取该版本对应的金额，避免总取最新版或串库",
        );
    }
    for (library, document, version) in [
        ("travel", "expense-policy", 9),
        ("finance", "expense-policy", 2),
        ("travel", "../expense-policy", 1),
        ("unknown", "expense-policy", 1),
    ] {
        differs(
            read_policy(library, document, version),
            Err(Error::UnknownPolicy),
            "拒绝不存在的制度组合",
        );
    }
}

#[test]
fn cites_codepoints_and_refuses_without_evidence() {
    for (library, question, version, amount) in [
        ("travel", "过夜能报多少？", 2, "650"),
        ("travel", "过夜能报多少？v1", 1, "500"),
        ("travel", "住宿 第1版", 1, "500"),
        ("travel", "住宿 第 1 版", 1, "500"),
        ("travel", "住宿 V2", 2, "650"),
        ("finance", "住宿上限？", 1, "450"),
    ] {
        let answer = ok(ask_policy(library, question), "使用本地制度离线核对");
        let Answer::Answered { answer, citations } = answer else {
            panic!("有明确证据时返回答复\n期望：含 {amount} 的答复与引用\n实际：{answer:?}");
        };
        differs(answer.contains(amount), true, "核对回答里的金额");
        differs(citations.len(), 1, "这一题只匹配一个条款");
        let cite = &citations[0];
        differs(
            (cite.library, cite.doc_id, cite.version),
            (library, "expense-policy", version),
            "核对引用指向对应知识库、文档和版本",
        );
        let policy = ok(
            read_policy(cite.library, cite.doc_id, cite.version),
            "按引用的完整身份重开原文",
        );
        let width = cite.end.saturating_sub(cite.start);
        let text: String = policy
            .markdown
            .chars()
            .skip(cite.start)
            .take(width)
            .collect();
        differs(
            text.as_str(),
            cite.quote,
            "用码点区间还原引用，避免汉字和 🧳 导致偏移",
        );
        differs(cite.quote.contains(amount), true, "核对原文引用里的金额");
    }
    for (question, reason) in [
        ("能带宠物吗？", "no_evidence"),
        ("高铁和住宿？", "ambiguous"),
        ("住宿 v1 第2版", "ambiguous"),
    ] {
        differs(
            ask_policy("travel", question),
            Ok(Answer::Refused { reason }),
            "没有唯一证据时拒答",
        );
    }
    for (library, question) in [
        ("travel", "住宿 v3"),
        ("travel", "住宿 v10"),
        ("travel", "住宿 第 3 版"),
        ("travel", "高铁 v3"),
        ("travel", "高铁第2版"),
        ("finance", "住宿 V2"),
    ] {
        differs(
            ask_policy(library, question),
            Err(Error::UnknownPolicy),
            &format!("显式指定的制度版本不存在：{library} / {question}"),
        );
    }
    for question in [" \t　".into(), "差".repeat(241)] {
        differs(
            ask_policy("travel", &question),
            Err(Error::InvalidQuestion),
            "拒绝去空白后不足 1 个或超过 240 个码点的提问",
        );
    }
    differs(
        ask_policy("travel", &format!(" \t{}　", "差".repeat(240))),
        Ok(Answer::Refused {
            reason: "no_evidence",
        }),
        "恰好 240 个码点时照常核对，首尾空白不计入长度",
    );
}

#[test]
fn allows_only_valid_report_actions() {
    let scratch = Scratch::new();
    let mut app = workbench(scratch.reports());
    differs(
        app.prepare("open_file", draft("标题", "正文")),
        Err(Error::UnsupportedAction),
        "只接受保存报告的固定操作名",
    );
    differs(
        app.prepare("save_report", draft("  ", "正文")),
        Err(Error::InvalidReport),
        "拒绝空白标题",
    );
    differs(
        app.prepare("save_report", draft(&"差".repeat(101), "正文")),
        Err(Error::InvalidReport),
        "拒绝超过 100 个字符的标题",
    );
    differs(
        app.prepare("save_report", draft("标题", " \n　")),
        Err(Error::InvalidReport),
        "拒绝去掉首尾空白后没有正文的报告",
    );
    differs(
        app.prepare("save_report", draft("标题", &"🧳".repeat(2001))),
        Err(Error::InvalidReport),
        "正文上限按字符计",
    );
    ok(
        app.prepare("save_report", draft(&"差".repeat(100), &"🧳".repeat(2000))),
        "接受恰好达到字数上限的中文和表情",
    );
}

#[test]
fn requires_one_confirm_and_honors_reject() {
    let scratch = Scratch::new();
    let mut app = workbench(scratch.reports());
    let declined = ok(
        app.prepare("save_report", draft("拒绝", "这份不存")),
        "准备另一条报告",
    );
    differs(
        ok(app.reports(), "确认前读报告").len(),
        0,
        "准备阶段不写磁盘",
    );
    ok(app.reject(&declined), "拒绝这次操作");
    differs(
        app.confirm(&declined),
        Err(Error::UnknownApproval),
        "拒绝后的编号无法再批准",
    );
    differs(
        app.confirm("invented"),
        Err(Error::UnknownApproval),
        "未知编号没有待确认内容",
    );
    let accepted = ok(
        app.prepare("save_report", draft(" 批准 ", " 正文\n第二行 ")),
        "准备有效报告",
    );
    let saved = ok(app.confirm(&accepted), "批准这一份报告");
    differs(saved.report.title.as_str(), "批准", "写入通过验证的标题");
    differs(
        saved.report.body.as_str(),
        "正文\n第二行",
        "正文保留内部换行",
    );
    differs(
        app.confirm(&accepted),
        Err(Error::UnknownApproval),
        "用过的编号无法重放",
    );
    differs(
        ok(app.reports(), "批准后读取报告").len(),
        1,
        "只留一份获批报告",
    );
}

#[test]
fn reopens_saved_reports() {
    let scratch = Scratch::new();
    let root = scratch.reports();
    let mut first = workbench(root.clone());
    let mut expected = Vec::new();
    for (title, body) in [
        ("财务", "最高 450 元。"),
        ("差旅🧳", "最高 650 元。\n引用版本 2"),
    ] {
        let id = ok(
            first.prepare("save_report", draft(title, body)),
            "准备一份独立报告",
        );
        expected.push(ok(first.confirm(&id), "把报告保存到磁盘").report);
    }
    drop(first);
    ok(
        fs::write(root.join("interrupted.tmp"), "未写完的临时内容"),
        "布置未发布的临时文件",
    );
    ok(
        fs::create_dir(root.join("folder.json")),
        "布置带 .json 后缀的目录",
    );
    let reopened = workbench(root.clone());
    expected.sort_by(|left, right| left.id.cmp(&right.id));
    differs(
        ok(
            reopened.reports(),
            "新工作台只从同一目录加载普通 .json 文件",
        ),
        expected,
        "按编号返回两份批准过的报告，保留标题和正文",
    );
    ok(fs::write(root.join("broken.json"), "{"), "布置损坏的报告");
    differs(
        reopened.reports(),
        Err(Error::Storage),
        "已发布报告无法读成 JSON 时返回存储错误",
    );
}

#[test]
fn retains_approval_when_saving_fails() {
    let scratch = Scratch::new();
    let root = scratch.reports();
    ok(fs::write(&root, "模拟不可写目录"), "布置写入失败");
    let (mut app, calls, _) = observe(&root, Notice::Unavailable);
    let id = ok(
        app.prepare("save_report", draft("待重试", "正文")),
        "即使磁盘有问题也能准备",
    );
    differs(
        app.confirm(&id),
        Err(Error::Storage),
        "本地保存失败时回传存储错误",
    );
    differs(
        app.reports(),
        Err(Error::Storage),
        "报告目录存在但读取失败时不能当作空列表",
    );
    ok(fs::remove_file(&root), "移除判题临时阻挡文件");
    ok(fs::create_dir(&root), "创建报告目录");
    let destination = root.join(format!("{id}.json"));
    let original = Report {
        id: id.clone(),
        title: "原报告".into(),
        body: "原正文".into(),
    };
    let bytes = ok(serde_json::to_vec(&original), "序列化用于碰撞的原报告");
    ok(fs::write(&destination, &bytes), "创建同编号的原报告");
    differs(
        app.confirm(&id),
        Err(Error::Storage),
        "同编号的报告已经存在，保存应失败",
    );
    differs(
        ok(fs::read(&destination), "读取发生碰撞后的原报告"),
        bytes,
        "保存失败不能覆盖已有的报告数据",
    );
    differs(calls.get(), 0, "两次保存失败都不能通知");
    ok(fs::remove_file(&destination), "移走判题用的同名报告");
    let receipt = ok(app.confirm(&id), "排除存储冲突后用同一编号重试");
    differs(receipt.report.id.as_str(), id.as_str(), "重试沿用批准编号");
    differs(
        receipt.report.title.as_str(),
        "待重试",
        "失败后保留待确认内容",
    );
    differs(
        ok(app.reports(), "加载重试结果").len(),
        1,
        "成功后只存在一份报告",
    );
}

struct ObservedNotice {
    root: PathBuf,
    calls: Rc<Cell<usize>>,
    visible: Rc<Cell<usize>>,
    outcome: Notice,
}

impl Notifier for ObservedNotice {
    fn report_saved(&self) -> Notice {
        self.calls.set(self.calls.get() + 1);
        let listed = workbench(self.root.clone()).reports();
        self.visible.set(listed.map_or(0, |reports| reports.len()));
        self.outcome
    }
}

fn observe(
    root: &Path,
    outcome: Notice,
) -> (Desktop<ObservedNotice>, Rc<Cell<usize>>, Rc<Cell<usize>>) {
    let calls = Rc::new(Cell::new(0));
    let visible = Rc::new(Cell::new(0));
    let notifier = ObservedNotice {
        root: root.into(),
        calls: calls.clone(),
        visible: visible.clone(),
        outcome,
    };
    (
        Desktop::new(FileStore::new(root.into()), notifier),
        calls,
        visible,
    )
}

#[test]
fn notifies_only_after_saving() {
    let scratch = Scratch::new();
    let root = scratch.reports();
    let (mut app, calls, visible) = observe(&root, Notice::Submitted);
    let id = ok(
        app.prepare("save_report", draft("差旅", "650 元")),
        "准备报告",
    );
    differs(calls.get(), 0, "准备时没有通知");
    ok(fs::write(&root, "判题用阻挡文件"), "布置存储失败");
    differs(app.confirm(&id), Err(Error::Storage), "报告暂时无法保存");
    differs(calls.get(), 0, "落盘失败时没有通知");
    ok(fs::remove_file(&root), "移除判题临时阻挡文件");
    let receipt = ok(app.confirm(&id), "批准时保存并通知");
    differs(receipt.notice, Notice::Submitted, "返回通知适配器的结果");
    differs(visible.get(), 1, "通知触发时另一份工作台已能读到报告");
    differs(
        app.confirm(&id),
        Err(Error::UnknownApproval),
        "拒绝重复批准",
    );
    differs(calls.get(), 1, "一份报告只通知一次");
}

#[test]
fn keeps_report_when_notice_is_unavailable() {
    let scratch = Scratch::new();
    let root = scratch.reports();
    let (mut app, calls, _) = observe(&root, Notice::Unavailable);
    let id = ok(
        app.prepare("save_report", draft("本机报告", "会议差旅")),
        "准备报告",
    );
    let receipt = ok(app.confirm(&id), "通知不可用时，仍然确认保存");
    differs(
        receipt.notice,
        Notice::Unavailable,
        "把通知不可用单独回传给界面",
    );
    differs(calls.get(), 1, "确实尝试通知一次");
    differs(
        ok(workbench(root).reports(), "重开报告列表"),
        vec![receipt.report],
        "通知失败没有回滚报告",
    );
}
