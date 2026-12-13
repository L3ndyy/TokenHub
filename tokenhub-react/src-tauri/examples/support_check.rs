//! Diagnostic: exercises the support features (key bundle, report, autostart round-trip)
//! without touching the UI. Run with `cargo run --example support_check`.

fn main() {
    let app = tokenhub::build_app();

    match tokenhub::export::export_keys(&app) {
        Ok(path) => {
            let size = std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
            println!("keys bundle: {path} ({size} bytes)");
        }
        Err(error) => println!("keys bundle failed: {error}"),
    }

    let report = tokenhub::export::diagnostics(&app, &[("Подключение".into(), 182, true)]);
    match report {
        Ok(path) => {
            let text = std::fs::read_to_string(&path).unwrap_or_default();
            println!("report: {path} ({} lines)", text.lines().count());
            println!("--- first lines");
            for line in text.lines().take(6) {
                println!("{line}");
            }
        }
        Err(error) => println!("report failed: {error}"),
    }

    let exe = std::env::current_exe().expect("exe path");
    println!("autostart before: {}", tokenhub::autostart::enabled());
    let _ = tokenhub::autostart::apply(true, &exe);
    println!("autostart after enable: {}", tokenhub::autostart::enabled());
    let _ = tokenhub::autostart::apply(false, &exe);
    println!("autostart after disable: {}", tokenhub::autostart::enabled());
}
