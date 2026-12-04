// Copyright (c) 2026. 千诚. Licensed under GPL v3.

//! 数据库运行时与前端通信的数据结构。

use serde::{Deserialize, Serialize};
use serde_json::{Map as JsonMap, Value as JsonValue};

/// 通用数据库执行方法，对齐前端 Drizzle 代理层的调用语义。
#[derive(Debug, Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum DatabaseQueryMethod {
    Run,
    All,
    Get,
    Values,
}

/// 前端发送到 Rust 数据库运行时的标准查询请求。
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseQueryRequest {
    pub sql: String,
    #[serde(default)]
    pub params: Vec<JsonValue>,
    pub method: DatabaseQueryMethod,
}

/// 统一查询响应格式，便于前端驱动同时处理普通查询和事务查询。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseQueryResponse {
    pub rows: Vec<JsonMap<String, JsonValue>>,
    pub rows_affected: u64,
    pub last_insert_id: Option<i64>,
}

/// SQLite 事务开启模式。
#[derive(Debug, Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum DatabaseTransactionBehavior {
    Deferred,
    Immediate,
    Exclusive,
}

impl DatabaseTransactionBehavior {
    /// 生成对应的 `BEGIN ...` 语句，由运行时统一执行。
    pub fn begin_sql(self) -> &'static str {
        match self {
            Self::Deferred => "BEGIN DEFERRED",
            Self::Immediate => "BEGIN IMMEDIATE",
            Self::Exclusive => "BEGIN EXCLUSIVE",
        }
    }
}

/// 备份导入模式。
#[derive(Debug, Clone, Copy, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum DatabaseImportMode {
    ChatOnly,
    SettingsOnly,
    Selected(DatabaseBackupSelection),
    #[default]
    Full,
}

impl DatabaseImportMode {
    pub fn selection(self) -> DatabaseBackupSelection {
        match self {
            Self::Selected(selection) => selection,
            _ => DatabaseBackupSelection {
                preferences: self != Self::ChatOnly,
                models: self != Self::ChatOnly,
                tools: self != Self::ChatOnly,
                mcp: self != Self::ChatOnly,
                browser: self != Self::ChatOnly,
                web_search: self != Self::ChatOnly,
                computer_use: self != Self::ChatOnly,
                conversations: self != Self::SettingsOnly,
                search_history: self != Self::SettingsOnly,
                knowledge: self == Self::Full,
            },
        }
    }

    pub fn validate(self) -> Result<(), String> {
        let selection = self.selection();
        if selection.preferences
            || selection.models
            || selection.tools
            || selection.mcp
            || selection.browser
            || selection.web_search
            || selection.computer_use
            || selection.conversations
            || selection.search_history
            || selection.knowledge
        {
            Ok(())
        } else {
            Err("database_backup_scope_unavailable".into())
        }
    }

    pub fn contains(self, requested: Self) -> bool {
        let available = self.selection();
        let requested = requested.selection();
        (!requested.preferences || available.preferences)
            && (!requested.models || available.models)
            && (!requested.tools || available.tools)
            && (!requested.mcp || available.mcp)
            && (!requested.browser || available.browser)
            && (!requested.web_search || available.web_search)
            && (!requested.computer_use || available.computer_use)
            && (!requested.conversations || available.conversations)
            && (!requested.search_history || available.search_history)
            && (!requested.knowledge || available.knowledge)
    }
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseBackupSelection {
    pub preferences: bool,
    pub models: bool,
    pub tools: bool,
    pub mcp: bool,
    pub browser: bool,
    pub web_search: bool,
    pub computer_use: bool,
    pub conversations: bool,
    pub search_history: bool,
    pub knowledge: bool,
}

impl<'de> Deserialize<'de> for DatabaseBackupSelection {
    fn deserialize<Deserializer>(deserializer: Deserializer) -> Result<Self, Deserializer::Error>
    where
        Deserializer: serde::Deserializer<'de>,
    {
        #[derive(Deserialize)]
        #[serde(rename_all = "camelCase", deny_unknown_fields)]
        struct SelectionInput {
            preferences: bool,
            models: bool,
            tools: bool,
            conversations: bool,
            search_history: bool,
            knowledge: Option<bool>,
            mcp: Option<bool>,
            browser: Option<bool>,
            web_search: Option<bool>,
            computer_use: Option<bool>,
        }

        let input = SelectionInput::deserialize(deserializer)?;
        let (mcp, browser, web_search, computer_use) = match (
            input.mcp,
            input.browser,
            input.web_search,
            input.computer_use,
        ) {
            (None, None, None, None) => (input.tools, input.tools, input.tools, input.tools),
            (Some(mcp), Some(browser), Some(web_search), Some(computer_use)) => {
                (mcp, browser, web_search, computer_use)
            }
            _ => return Err(serde::de::Error::custom("Incomplete backup tool selection")),
        };
        Ok(Self {
            preferences: input.preferences,
            models: input.models,
            tools: input.tools,
            mcp,
            browser,
            web_search,
            computer_use,
            conversations: input.conversations,
            search_history: input.search_history,
            knowledge: input.knowledge.unwrap_or(false),
        })
    }
}

/// 备份导入请求。
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseImportRequest {
    pub source_path: String,
    pub mode: DatabaseImportMode,
}
