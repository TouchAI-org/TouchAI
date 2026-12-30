// Copyright (c) 2026. 千诚. Licensed under GPL v3.

//! 内置工具原生能力。

mod bash;
mod process_utils;
mod shell;
mod types;
#[cfg(target_os = "windows")]
mod windows_process_resume;

pub use super::execution_cancellation::ExecutionCancellationRegistry as BuiltInProcessExecutionRegistry;
pub use bash::execute_bash;
pub use shell::available_shells;
pub use types::{
    BuiltInBashEvent, BuiltInBashExecutionRequest, BuiltInBashExecutionResponse,
    BuiltInBashStreamChunk, BuiltInCommandShell,
};

pub type BashExecutionRegistry = BuiltInProcessExecutionRegistry;

/// Verification is file IO, so it runs off the UI thread and only blocks the calls that need it.
pub fn prewarm_bash_runtime() {
    tauri::async_runtime::spawn_blocking(|| {
        let rtk = crate::core::system::bundled::get_bundled_rtk_directory();
        let rg = crate::core::system::bundled::get_bundled_rg_directory();
        for (tool, outcome) in [("RTK", rtk), ("ripgrep", rg)] {
            match outcome {
                Ok(Some(_)) => log::info!("Verified the packaged {tool}."),
                Ok(None) => log::info!("No packaged {tool} is declared for this target."),
                Err(error) => log::warn!("Failed to verify the packaged {tool}: {error}"),
            }
        }
        match crate::core::system::bundled::get_bundled_native_host() {
            Ok(_) => log::info!("Verified the packaged native host."),
            Err(error) => log::warn!("Failed to verify the packaged native host: {error}"),
        }
    });
}
