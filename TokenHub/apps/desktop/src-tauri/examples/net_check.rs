//! Diagnostic: latency to the endpoints and the update check, printed once.
//! Run with `cargo run --example net_check` (never shipped with the app).

fn main() {
    let app = tokenhub::build_app();
    let runtime = tokio::runtime::Runtime::new().expect("runtime");
    runtime.block_on(async {
        println!("--- latency");
        for entry in tokenhub::proxy::probes::latency(&app).await {
            println!("{:<18} ok={} {} мс", entry.name, entry.ok, entry.ms);
        }
        println!("--- updates");
        match tokenhub::updates::check(&app).await {
            Ok(info) => println!(
                "current={} latest={} newer={} tag={} asset={:?} size={} channel={}",
                info.current,
                info.latest,
                info.newer,
                info.tag,
                info.asset_name,
                info.asset_size,
                info.channel
            ),
            Err(error) => println!("failed: {error}"),
        }
    });
}
