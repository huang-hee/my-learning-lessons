//! 同一次读取，换几种能力配置，看 Tauri 怎样回答。
//! 示例用 add_capability 在运行时添加能力，方便放在一起比较；真实项目写在 capabilities 目录里。

use std::sync::mpsc;
use std::{env, fs};

use serde_json::{Value, json};
use tauri::ipc::{CallbackFn, InvokeBody, InvokeResponse, InvokeResponseBody};
use tauri::test::{INVOKE_KEY, MockRuntime, mock_builder};
use tauri::webview::InvokeRequest;
use tauri::{App, Manager, WebviewWindowBuilder};

const LOCAL: &str = if cfg!(windows) {
    "http://tauri.localhost"
} else {
    "tauri://localhost"
};

// region own-command
/// 自己写的命令直接用标准库读文件，fs 插件的作用域管不到这里。
#[tauri::command]
fn read_note(name: String) -> Result<String, String> {
    let path = env::temp_dir().join("permission-lab/notes").join(name);
    fs::read_to_string(path).map_err(|_| "读不到".to_owned())
}
// endregion own-command

fn main() {
    let folder = env::temp_dir().join("permission-lab");
    fs::create_dir_all(folder.join("notes")).expect("无法创建示例目录");
    fs::write(folder.join("notes/trip.txt"), "住宿 620 元").expect("无法写示例文件");
    fs::write(folder.join("notes/salary.txt"), "工资").expect("无法写示例文件");
    fs::write(folder.join("plan.txt"), "别的文件").expect("无法写示例文件");

    let app = mock_builder()
        .plugin(tauri_plugin_fs::init())
        .invoke_handler(tauri::generate_handler![read_note])
        .build(tauri::generate_context!())
        .expect("无法创建示例应用");

    println!("一、没有能力文件");
    read(&app, "none", "notes/trip.txt");

    println!("\n二、只放行命令，没有写作用域");
    // region command-only
    grant(
        &app,
        json!({
            "identifier": "command-only",
            "windows": ["command-only"],
            "permissions": ["fs:allow-read-text-file"]
        }),
    );
    // endregion command-only
    read(&app, "command-only", "notes/trip.txt");

    println!("\n三、放行 notes 里的 .txt，但 deny 了 salary.txt");
    // region scoped
    grant(
        &app,
        json!({
            "identifier": "scoped",
            "windows": ["scoped"],
            "permissions": [{
                "identifier": "fs:allow-read-text-file",
                "allow": [{ "path": "$TEMP/permission-lab/notes/*.txt" }],
                "deny": [{ "path": "$TEMP/permission-lab/notes/salary.txt" }]
            }]
        }),
    );
    // endregion scoped
    read(&app, "scoped", "notes/trip.txt");
    read(&app, "scoped", "notes/salary.txt");
    read(&app, "scoped", "plan.txt");

    println!("\n四、又来一份能力文件，窗口写成 *");
    // region everyone
    grant(
        &app,
        json!({
            "identifier": "everyone",
            "windows": ["*"],
            "permissions": [
                { "identifier": "fs:scope", "allow": [{ "path": "$TEMP/permission-lab/**" }] },
                "allow-read-note"
            ]
        }),
    );
    // endregion everyone
    read(&app, "scoped", "plan.txt");
    read(&app, "scoped", "notes/salary.txt");

    println!("\n五、自己的命令读同一个文件");
    call(
        &app,
        "scoped",
        LOCAL,
        "read_note",
        json!({ "name": "salary.txt" }),
    );

    println!("\n六、同一个窗口跳到了外部网页");
    let remote = "https://example.com";
    call(
        &app,
        "scoped",
        remote,
        "read_note",
        json!({ "name": "trip.txt" }),
    );

    println!("\n七、只在手机上生效的能力文件");
    // region platforms
    grant(
        &app,
        json!({
            "identifier": "phone",
            "platforms": ["iOS", "android"],
            "windows": ["phone"],
            "permissions": ["fs:allow-read-text-file"]
        }),
    );
    // endregion platforms
    read(&app, "phone", "notes/trip.txt");

    println!("\n八、在 guest 的能力文件里禁止 read_note");
    // region deny
    grant(
        &app,
        json!({
            "identifier": "guest",
            "windows": ["guest"],
            "permissions": ["deny-read-note"]
        }),
    );
    // endregion deny
    let trip = json!({ "name": "trip.txt" });
    call(&app, "guest", LOCAL, "read_note", trip.clone());
    call(&app, "scoped", LOCAL, "read_note", trip);

    let _ = fs::remove_dir_all(folder);
}

fn grant(app: &App<MockRuntime>, capability: Value) {
    app.add_capability(capability.to_string())
        .expect("能力文件写错了");
}

fn read(app: &App<MockRuntime>, window: &str, path: &str) {
    let full = env::temp_dir().join("permission-lab").join(path);
    print!("{path}：");
    call(
        app,
        window,
        LOCAL,
        "plugin:fs|read_text_file",
        json!({ "path": full }),
    );
}

/// 让 window 里来自 url 的页面调用命令，打印结果的第一行。
fn call(app: &App<MockRuntime>, window: &str, url: &str, command: &str, arguments: Value) {
    let page = app.get_webview_window(window).unwrap_or_else(|| {
        WebviewWindowBuilder::new(app, window, Default::default())
            .build()
            .expect("无法创建模拟窗口")
    });
    let request = InvokeRequest {
        cmd: command.into(),
        callback: CallbackFn(0),
        error: CallbackFn(1),
        url: url.parse().expect("固定地址"),
        body: InvokeBody::Json(arguments),
        headers: Default::default(),
        invoke_key: INVOKE_KEY.into(),
    };
    let (sender, receiver) = mpsc::channel();
    page.as_ref().clone().on_message(
        request,
        Box::new(move |_, _, response, _, _| {
            let _ = sender.send(response);
        }),
    );
    let text = match receiver.recv().expect("命令没有返回") {
        InvokeResponse::Ok(InvokeResponseBody::Json(text)) => format!("成功 {text}"),
        InvokeResponse::Ok(InvokeResponseBody::Raw(bytes)) => {
            format!("成功 {}", String::from_utf8_lossy(&bytes))
        }
        InvokeResponse::Err(error) => format!("拒绝 {}", error.0),
    };
    let temp = env::temp_dir().display().to_string();
    let text = text.replace("\\n", "\n").replace(&temp, "<临时目录>/");
    // 第一种拒绝会把相关权限全列出来，只留开头
    match text.split_once(" Permissions associated") {
        Some((first, _)) => println!("{first} …"),
        None => println!("{text}"),
    }
}
