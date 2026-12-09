// Copyright (c) 2026. 千诚. Licensed under GPL v3.

//! 剪贴板运行时模块。

mod html;
mod image;
mod payload;
mod runtime;
mod write;

pub use payload::ClipboardPayload;
pub use runtime::ClipboardRuntime;
