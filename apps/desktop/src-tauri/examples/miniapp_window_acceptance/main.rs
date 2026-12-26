// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

#[cfg(windows)]
#[path = "windows.rs"]
mod platform;

fn main() {
    #[cfg(windows)]
    platform::run();
    #[cfg(not(windows))]
    {
        eprintln!("This acceptance probe requires Windows and WebView2 >=156.");
        std::process::exit(2);
    }
}
