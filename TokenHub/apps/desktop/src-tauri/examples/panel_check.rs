//! Diagnostic: proves the panel handshake works with the stored access key.
//! Run with `cargo run --example panel_check` (never shipped with the app).

fn main() {
    let app = tokenhub::build_app();
    let runtime = tokio::runtime::Runtime::new().expect("runtime");
    let key = app.settings.read().unwrap().access_key.clone();
    if key.trim().is_empty() {
        println!("access key is not set");
        return;
    }
    let base = tokenhub::panel::base_urls(&app.settings.read().unwrap()).join("  ->  ");
    println!("panel base candidates: {base}");
    runtime.block_on(async {
        match tokenhub::panel::activate(&app, &key).await {
            Ok(label) => println!("activate: OK, label = {label}"),
            Err(error) => println!("activate: FAILED, {error}"),
        }
        let snapshot = tokenhub::panel::sync(&app).await;
        println!(
            "sync: denied={} key_unknown={} unavailable={} label={} messages={} skills={} plan_expires={:?} bot={}",
            snapshot.denied,
            snapshot.key_unknown,
            snapshot.server_unavailable,
            snapshot.label,
            snapshot.messages.len(),
            snapshot.skills.len(),
            snapshot.plan.expires_at,
            snapshot.bot
        );
    });
}
