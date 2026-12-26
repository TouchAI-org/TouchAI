// Copyright (c) 2026. 千诚. Licensed under GPL v3.

//! 核心功能模块
//!
//! 分为窗口域与系统能力域。

pub mod analytics;
pub mod browser;
pub mod built_in_tools;
pub mod computer_use;
pub mod database;
pub mod download;
pub(crate) mod execution_cancellation;
pub mod mcp;
pub mod miniapp;
#[path = "miniapp/runtime.rs"]
pub mod miniapp_runtime;
pub mod observability;
pub mod privacy_filter;
pub mod product_config;
pub mod search;
pub mod setup;
pub mod storage;
pub mod system;
pub mod updater;
pub mod window;
