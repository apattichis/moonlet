// Prevents an extra console window on Windows in release builds. It also means the
// agents' hooks (`moonlet hook ...`) never flash a console window.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if let Some(code) = moonlet_lib::cli(&args) {
        std::process::exit(code);
    }
    moonlet_lib::run();
}
