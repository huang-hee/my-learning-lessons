use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use travel_desk::drafter::TemplateDrafter;
use travel_desk::policy::SampleDirectory;
use travel_desk::{Backend, configure, context};

fn main() {
    let samples = std::env::args_os()
        .nth(1)
        .map_or_else(|| PathBuf::from("samples"), PathBuf::from);
    let backend = Backend {
        source: Arc::new(SampleDirectory(samples)),
        drafter: Arc::new(TemplateDrafter {
            pause: Duration::from_millis(120),
        }),
    };
    configure(tauri::Builder::default(), backend)
        .run(context())
        .expect("无法启动差旅制度台");
}
