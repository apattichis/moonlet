fn main() {
    // Updates are built in once the release key's public half is in updater.pub (RELEASING.md).
    println!("cargo::rerun-if-changed=updater.pub");
    println!("cargo::rustc-check-cfg=cfg(updater)");
    if std::fs::read_to_string("updater.pub").is_ok_and(|key| !key.trim().is_empty()) {
        println!("cargo::rustc-cfg=updater");
    }
    tauri_build::build()
}
