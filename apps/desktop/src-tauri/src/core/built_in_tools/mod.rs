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
pub use types::{
    BuiltInBashEvent, BuiltInBashExecutionRequest, BuiltInBashExecutionResponse,
    BuiltInBashStreamChunk, BuiltInCommandShell,
};

pub type BashExecutionRegistry = BuiltInProcessExecutionRegistry;

pub async fn default_shell() -> Result<BuiltInCommandShell, String> {
    shell::resolve_shell(None)
        .await
        .map(|resolved| resolved.shell)
}

pub fn prewarm_bash_runtime() -> bool {
    crate::core::system::bundled::get_bundled_rtk_directory().is_some()
}
