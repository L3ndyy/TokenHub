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
    let _ = tokenhub::autostart::apply(true, false, &exe);
    println!("autostart after enable: {}", tokenhub::autostart::enabled());
    let _ = tokenhub::autostart::apply(false, false, &exe);
    println!(
        "autostart after disable: {}",
        tokenhub::autostart::enabled()
    );

    // Weekly limits: a quota error must park the key for seven days, and a second check must
    // keep the same date instead of pushing it further.
    let mut settings = tokenhub::settings::AppSettings::default();
    settings.keys.push(tokenhub::settings::ApiKeyEntry {
        id: "test".into(),
        label: "Тест".into(),
        key: "thk_test".into(),
        ..Default::default()
    });
    let notice = tokenhub::proxy::pool::mark_key(
        &mut settings,
        "test",
        tokenhub::proxy::pool::Fault::Exhausted,
        "",
        429,
        "",
    );
    let first = settings.keys[0]
        .exhausted_until_utc
        .clone()
        .unwrap_or_default();
    let notice2 = tokenhub::proxy::pool::mark_key(
        &mut settings,
        "test",
        tokenhub::proxy::pool::Fault::Exhausted,
        "",
        429,
        "",
    );
    let second = settings.keys[0]
        .exhausted_until_utc
        .clone()
        .unwrap_or_default();
    println!(
        "weekly: first={first} second={second} stable={}",
        first == second
    );
    println!("weekly notes: {notice} / {notice2}");
}
