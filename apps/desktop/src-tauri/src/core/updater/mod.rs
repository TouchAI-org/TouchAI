// Copyright (c) 2026. 千诚. Licensed under GPL v3.

//! Velopack-backed application update support.

mod download;
pub mod notification;

#[cfg(test)]
mod download_tests;

use semver::{Prerelease, Version};
use serde::{Deserialize, Serialize};
use std::{
    cmp::Ordering,
    collections::BTreeMap,
    path::Path,
    sync::{mpsc, Arc, Mutex},
    time::Duration,
};
use tauri::{AppHandle, Emitter, Runtime};
use velopack::{
    bundle::Manifest as VelopackManifest,
    sources::{AutoSource, UpdateSource},
    Error as VelopackError, UpdateCheck, UpdateInfo, UpdateManager, UpdateOptions, VelopackAsset,
    VelopackAssetFeed,
};

#[cfg(test)]
use crate::core::product_config::ProductConfig;
use crate::core::product_config::{product_config, ProductUpdatePolicy};

#[cfg(test)]
const PRODUCT_CONFIG_JSON: &str =
    include_str!(concat!(env!("CARGO_MANIFEST_DIR"), "/../product.json"));
const UPDATE_SOURCE_OVERRIDE_ENV: &str = "TOUCHAI_UPDATE_SOURCE_OVERRIDE";
const DOWNLOAD_PROGRESS_EVENT: &str = "updater://download-progress";
const VELOPACK_WORKER_STACK_SIZE: usize = 8 * 1024 * 1024;
const MAXIMUM_DELTAS_BEFORE_FULL_FALLBACK: i32 = 10;
const UPDATE_FEED_TIMEOUT_SECONDS: u64 = 5;

#[derive(Clone, Default)]
pub struct AppUpdaterState {
    updates: Arc<Mutex<UpdateCandidates>>,
    check_locks: Arc<ChannelCheckLocks>,
}

#[derive(Default)]
struct ChannelCheckLocks {
    stable: Mutex<()>,
    beta: Mutex<()>,
    nightly: Mutex<()>,
}

#[derive(Default)]
struct UpdateCandidates {
    checked: BTreeMap<AppUpdateChannel, PendingUpdate>,
    downloaded: Option<PendingUpdate>,
}

#[derive(Debug, Clone)]
struct PendingUpdate {
    channel: AppUpdateChannel,
    update: UpdateInfo,
}

#[derive(Debug, Clone, Copy, Deserialize, Serialize, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "snake_case")]
pub enum AppUpdateChannel {
    Stable,
    Beta,
    Nightly,
}

impl AppUpdateChannel {
    fn as_str(self) -> &'static str {
        match self {
            Self::Stable => "stable",
            Self::Beta => "beta",
            Self::Nightly => "nightly",
        }
    }
}

impl TryFrom<&str> for AppUpdateChannel {
    type Error = VelopackError;

    fn try_from(value: &str) -> Result<Self, Self::Error> {
        match value {
            "stable" => Ok(Self::Stable),
            "beta" => Ok(Self::Beta),
            "nightly" => Ok(Self::Nightly),
            other => Err(VelopackError::Other(format!("不支持的更新通道：{other}"))),
        }
    }
}

impl Default for AppUpdateChannel {
    fn default() -> Self {
        Self::Stable
    }
}

impl AppUpdaterState {
    fn with_channel_check<T>(
        &self,
        channel: AppUpdateChannel,
        check: impl FnOnce() -> Result<T, String>,
    ) -> Result<T, String> {
        let lock = match channel {
            AppUpdateChannel::Stable => &self.check_locks.stable,
            AppUpdateChannel::Beta => &self.check_locks.beta,
            AppUpdateChannel::Nightly => &self.check_locks.nightly,
        };
        let _guard = lock.lock().map_err(|_| "更新检查锁已损坏".to_string())?;
        check()
    }

    fn remember_checked_update(&self, update: PendingUpdate) -> Result<(), String> {
        self.updates
            .lock()
            .map_err(|_| "更新状态锁已损坏".to_string())?
            .checked
            .insert(update.channel, update);
        Ok(())
    }

    fn clear_checked_update(&self, channel: AppUpdateChannel) -> Result<(), String> {
        self.updates
            .lock()
            .map_err(|_| "更新状态锁已损坏".to_string())?
            .checked
            .remove(&channel);
        Ok(())
    }

    fn candidate_for_download(
        &self,
        channel: AppUpdateChannel,
        version: &str,
        file_name: &str,
    ) -> Result<PendingUpdate, String> {
        let updates = self
            .updates
            .lock()
            .map_err(|_| "更新状态锁已损坏".to_string())?;
        let update = updates
            .checked
            .get(&channel)
            .ok_or_else(|| "没有可下载的更新，请先检查更新".to_string())?;
        ensure_update_identity(update, channel, version, file_name)?;
        Ok(update.clone())
    }

    fn remember_downloaded_update(&self, update: PendingUpdate) -> Result<(), String> {
        self.updates
            .lock()
            .map_err(|_| "更新状态锁已损坏".to_string())?
            .downloaded = Some(update);
        Ok(())
    }

    fn downloaded_for_install(
        &self,
        channel: AppUpdateChannel,
        version: &str,
        file_name: &str,
    ) -> Result<PendingUpdate, String> {
        let updates = self
            .updates
            .lock()
            .map_err(|_| "更新状态锁已损坏".to_string())?;
        let update = updates
            .downloaded
            .as_ref()
            .ok_or_else(|| "没有已下载的更新，请先下载更新".to_string())?;
        ensure_update_identity(update, channel, version, file_name)?;
        Ok(update.clone())
    }

    pub fn validate_install(
        &self,
        channel: AppUpdateChannel,
        version: &str,
        file_name: &str,
    ) -> Result<(), String> {
        self.downloaded_for_install(channel, version, file_name)
            .map(|_| ())
    }
}

fn ensure_update_identity(
    update: &PendingUpdate,
    channel: AppUpdateChannel,
    version: &str,
    file_name: &str,
) -> Result<(), String> {
    let target = &update.update.TargetFullRelease;
    if update.channel != channel || target.Version != version || target.FileName != file_name {
        return Err("所选更新已变化，请重新检查更新".to_string());
    }
    Ok(())
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AppUpdateInfo {
    pub version: String,
    pub file_name: String,
    pub notes: Option<String>,
    pub size_bytes: Option<u64>,
    pub download_kind: AppUpdateDownloadKind,
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum AppUpdateDownloadKind {
    Delta,
    Full,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AppUpdateRequirement {
    pub required: bool,
    pub minimum_supported_version: Option<String>,
    pub required_severity: Option<String>,
    pub required_reason: Option<String>,
    pub target_satisfies_requirement: bool,
}

impl AppUpdateRequirement {
    fn neutral() -> Self {
        Self {
            required: false,
            minimum_supported_version: None,
            required_severity: None,
            required_reason: None,
            target_satisfies_requirement: true,
        }
    }
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AppUpdateChannelLatest {
    pub version: String,
    pub tag: String,
    pub release_url: String,
    pub published_at: Option<String>,
    pub prerelease: bool,
    #[serde(default)]
    pub release_notes: Option<String>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub release_notes_by_locale: BTreeMap<String, String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub release_history: Vec<AppUpdateReleaseHistoryEntry>,
    #[serde(default)]
    pub downloads: Vec<AppUpdateDownload>,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AppUpdateReleaseHistoryEntry {
    pub version: String,
    #[serde(default)]
    pub published_at: Option<String>,
    #[serde(default)]
    pub release_notes: Option<String>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub release_notes_by_locale: BTreeMap<String, String>,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AppUpdateDownload {
    pub kind: String,
    pub name: String,
    pub url: String,
    pub size_bytes: Option<u64>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum AppUpdateCheckResult {
    #[serde(rename_all = "camelCase")]
    Available {
        channel: AppUpdateChannel,
        current_version: String,
        latest: Option<AppUpdateChannelLatest>,
        update: AppUpdateInfo,
        requirement: AppUpdateRequirement,
    },
    #[serde(rename_all = "camelCase")]
    NotAvailable {
        channel: AppUpdateChannel,
        current_version: String,
        latest: Option<AppUpdateChannelLatest>,
        requirement: AppUpdateRequirement,
    },
    #[serde(rename_all = "camelCase")]
    Unsupported {
        channel: AppUpdateChannel,
        current_version: Option<String>,
        latest: Option<AppUpdateChannelLatest>,
        reason: AppUpdateUnsupportedReason,
        message: String,
        requirement: AppUpdateRequirement,
    },
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum AppUpdateUnsupportedReason {
    NotInstalled,
}

#[derive(Debug, Clone, Default)]
struct ProductUpdateFeedMetadata {
    latest: Option<AppUpdateChannelLatest>,
    policy: ProductUpdatePolicy,
}

#[derive(Debug, Clone, Deserialize)]
#[allow(non_snake_case)]
struct ProductReleaseFeedDocument {
    #[serde(default)]
    Assets: Vec<VelopackAsset>,
    SchemaVersion: u32,
    Product: String,
    DisplayName: String,
    Channel: String,
    GeneratedAt: String,
    Latest: Option<AppUpdateChannelLatest>,
    #[serde(default)]
    History: Vec<AppUpdateReleaseHistoryEntry>,
    Policy: ProductUpdatePolicy,
}

#[derive(Debug, Clone)]
struct ParsedProductReleaseFeed {
    feed: VelopackAssetFeed,
    metadata: ProductUpdateFeedMetadata,
}

#[cfg(test)]
fn release_feed_url_from_config(
    config: &ProductConfig,
    channel: AppUpdateChannel,
) -> Result<String, String> {
    let channel_name = channel.as_str();
    if !config.services.updates.channels.contains_key(channel_name) {
        return Err(format!(
            "services.updates.channels does not include {channel_name}."
        ));
    }

    let base_url = config.services.updates.base_url.trim_end_matches('/');
    Ok(format!("{base_url}/releases.{channel_name}.json"))
}

fn parse_product_release_feed(
    json: &str,
    expected_product: &str,
    expected_channel: AppUpdateChannel,
) -> Result<ParsedProductReleaseFeed, String> {
    let document: ProductReleaseFeedDocument =
        serde_json::from_str(json).map_err(|error| format!("解析更新 feed 失败：{error}"))?;

    if document.SchemaVersion != 1 {
        return Err("更新 feed SchemaVersion must be 1.".to_string());
    }

    if document.Product != expected_product {
        return Err(format!(
            "更新 feed Product 不匹配：期望 {expected_product}，实际 {}。",
            document.Product
        ));
    }

    if document.Channel != expected_channel.as_str() {
        return Err(format!(
            "更新 feed channel 不匹配：期望 {}，实际 {}。",
            expected_channel.as_str(),
            document.Channel
        ));
    }

    let _ = (document.DisplayName, document.GeneratedAt);
    let mut latest = document.Latest;
    if let Some(latest) = latest.as_mut() {
        latest.release_history = document.History;
    }
    Ok(ParsedProductReleaseFeed {
        feed: VelopackAssetFeed {
            Assets: document.Assets,
        },
        metadata: ProductUpdateFeedMetadata {
            latest,
            policy: document.Policy,
        },
    })
}

#[derive(Clone)]
struct ProductHttpUpdateSource {
    base_url: String,
    product: String,
    metadata: Arc<Mutex<ProductUpdateFeedMetadata>>,
}

impl ProductHttpUpdateSource {
    fn new(base_url: &str, product: &str) -> Self {
        Self {
            base_url: base_url.trim_end_matches('/').to_string(),
            product: product.to_string(),
            metadata: Arc::new(Mutex::new(ProductUpdateFeedMetadata::default())),
        }
    }

    fn metadata(&self) -> ProductUpdateFeedMetadata {
        self.metadata
            .lock()
            .map(|metadata| metadata.clone())
            .unwrap_or_default()
    }

    fn update_metadata(&self, metadata: ProductUpdateFeedMetadata) {
        if let Ok(mut current) = self.metadata.lock() {
            *current = metadata;
        }
    }
}

impl UpdateSource for ProductHttpUpdateSource {
    fn get_release_feed(
        &self,
        channel: &str,
        app: &VelopackManifest,
        staged_user_id: &str,
    ) -> Result<VelopackAssetFeed, VelopackError> {
        let channel = AppUpdateChannel::try_from(channel)?;
        let feed_url = release_feed_url_from_parts(&self.base_url, channel, app, staged_user_id)?;
        let client = reqwest::blocking::Client::builder()
            .timeout(Duration::from_secs(UPDATE_FEED_TIMEOUT_SECONDS))
            .build()
            .map_err(|error| VelopackError::Other(format!("创建更新 feed 客户端失败：{error}")))?;
        let body = client
            .get(feed_url)
            .send()
            .map_err(|error| VelopackError::Other(format!("拉取更新 feed 失败：{error}")))?
            .error_for_status()
            .map_err(|error| VelopackError::Other(format!("拉取更新 feed 失败：{error}")))?
            .text()
            .map_err(|error| VelopackError::Other(format!("读取更新 feed 失败：{error}")))?;
        let parsed = parse_product_release_feed(&body, &self.product, channel)
            .map_err(VelopackError::Other)?;
        self.update_metadata(parsed.metadata.clone());
        Ok(parsed.feed)
    }

    fn download_release_entry(
        &self,
        asset: &VelopackAsset,
        local_file: &Path,
        progress_sender: Option<mpsc::Sender<i16>>,
    ) -> Result<(), VelopackError> {
        download::download_package(&self.base_url, asset, local_file, progress_sender)
    }
}

fn release_feed_url_from_parts(
    base_url: &str,
    channel: AppUpdateChannel,
    app: &VelopackManifest,
    staged_user_id: &str,
) -> Result<String, VelopackError> {
    let path = format!("{}/", base_url.trim_end_matches('/'));
    let url = reqwest::Url::parse(&path)
        .map_err(|error| VelopackError::Other(format!("更新 feed URL 无效：{error}")))?;
    let mut releases_url = url
        .join(&format!("releases.{}.json", channel.as_str()))
        .map_err(|error| VelopackError::Other(format!("更新 feed URL 无效：{error}")))?;
    releases_url.set_query(Some(
        format!(
            "localVersion={}&id={}&stagingId={}",
            app.version, app.id, staged_user_id
        )
        .as_str(),
    ));
    Ok(releases_url.to_string())
}

fn release_feed_url_without_runtime_query(
    base_url: &str,
    channel: AppUpdateChannel,
) -> Result<String, VelopackError> {
    let path = format!("{}/", base_url.trim_end_matches('/'));
    let url = reqwest::Url::parse(&path)
        .map_err(|error| VelopackError::Other(format!("更新 feed URL 无效：{error}")))?;
    let releases_url = url
        .join(&format!("releases.{}.json", channel.as_str()))
        .map_err(|error| VelopackError::Other(format!("更新 feed URL 无效：{error}")))?;
    Ok(releases_url.to_string())
}

fn fetch_product_release_feed_metadata(
    channel: AppUpdateChannel,
) -> Result<ProductUpdateFeedMetadata, String> {
    let config = product_config()?;
    let feed_url =
        release_feed_url_without_runtime_query(&config.services.updates.base_url, channel)
            .map_err(|error| format!("构建更新 feed URL 失败：{error}"))?;
    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(UPDATE_FEED_TIMEOUT_SECONDS))
        .build()
        .map_err(|error| format!("创建更新 feed 客户端失败：{error}"))?;
    let body = client
        .get(feed_url)
        .send()
        .map_err(|error| format!("拉取更新 feed 失败：{error}"))?
        .error_for_status()
        .map_err(|error| format!("拉取更新 feed 失败：{error}"))?
        .text()
        .map_err(|error| format!("读取更新 feed 失败：{error}"))?;
    parse_product_release_feed(&body, &config.product, channel).map(|parsed| parsed.metadata)
}

#[cfg(test)]
fn version_is_less_than(value: &str, minimum: &str) -> bool {
    match (Version::parse(value), Version::parse(minimum)) {
        (Ok(value), Ok(minimum)) => compare_app_versions(&value, &minimum) == Ordering::Less,
        _ => false,
    }
}

#[cfg(test)]
fn version_is_at_least(value: &str, minimum: &str) -> bool {
    match (Version::parse(value), Version::parse(minimum)) {
        (Ok(value), Ok(minimum)) => compare_app_versions(&value, &minimum) != Ordering::Less,
        _ => false,
    }
}

fn compare_app_versions(value: &Version, minimum: &Version) -> Ordering {
    value
        .major
        .cmp(&minimum.major)
        .then_with(|| value.minor.cmp(&minimum.minor))
        .then_with(|| value.patch.cmp(&minimum.patch))
        .then_with(|| compare_app_prerelease(&value.pre, &minimum.pre))
}

fn compare_app_prerelease(value: &Prerelease, minimum: &Prerelease) -> Ordering {
    match (value.is_empty(), minimum.is_empty()) {
        (true, true) => Ordering::Equal,
        (true, false) => Ordering::Greater,
        (false, true) => Ordering::Less,
        (false, false) => {
            let value_rank = prerelease_channel_rank(value);
            let minimum_rank = prerelease_channel_rank(minimum);
            match (value_rank, minimum_rank) {
                (Some(value_rank), Some(minimum_rank)) if value_rank != minimum_rank => {
                    value_rank.cmp(&minimum_rank)
                }
                _ => value.cmp(minimum),
            }
        }
    }
}

fn prerelease_channel_rank(value: &Prerelease) -> Option<u8> {
    match value.as_str().split('.').next() {
        Some("nightly") => Some(0),
        Some("alpha") => Some(1),
        Some("beta") => Some(2),
        Some("rc") => Some(3),
        _ => None,
    }
}

fn update_requirement_from_policy(
    policy: &ProductUpdatePolicy,
    current_version: Option<&str>,
    target_version: Option<&str>,
) -> AppUpdateRequirement {
    let Some(minimum_supported_version) = policy.minimum_supported_version.as_deref() else {
        return AppUpdateRequirement {
            required: false,
            minimum_supported_version: None,
            required_severity: policy.required_severity.clone(),
            required_reason: policy.required_reason.clone(),
            target_satisfies_requirement: true,
        };
    };

    let Ok(minimum_supported_version) = Version::parse(minimum_supported_version) else {
        return AppUpdateRequirement {
            required: false,
            minimum_supported_version: policy.minimum_supported_version.clone(),
            required_severity: policy.required_severity.clone(),
            required_reason: policy.required_reason.clone(),
            target_satisfies_requirement: true,
        };
    };

    let current_is_supported = current_version
        .and_then(|version| Version::parse(version).ok())
        .is_some_and(|version| compare_app_versions(&version, &minimum_supported_version).is_ge());
    let target_satisfies_requirement = target_version
        .and_then(|version| Version::parse(version).ok())
        .is_some_and(|version| compare_app_versions(&version, &minimum_supported_version).is_ge());
    let required = !current_is_supported;

    AppUpdateRequirement {
        required,
        minimum_supported_version: policy.minimum_supported_version.clone(),
        required_severity: policy.required_severity.clone(),
        required_reason: policy.required_reason.clone(),
        target_satisfies_requirement: if required {
            target_satisfies_requirement
        } else {
            true
        },
    }
}

fn neutral_update_requirement() -> AppUpdateRequirement {
    AppUpdateRequirement::neutral()
}

struct AppUpdateManager {
    manager: UpdateManager,
    metadata_source: Option<ProductHttpUpdateSource>,
}

impl AppUpdateManager {
    fn metadata(&self) -> ProductUpdateFeedMetadata {
        self.metadata_source
            .as_ref()
            .map(ProductHttpUpdateSource::metadata)
            .unwrap_or_default()
    }
}

fn manager(channel: AppUpdateChannel) -> Result<AppUpdateManager, VelopackError> {
    if let Some(source_override) = update_source_override_from_env(|key| std::env::var(key)) {
        let manager = UpdateManager::new(
            AutoSource::new(&source_override),
            Some(update_options(channel)),
            None,
        )?;
        return Ok(AppUpdateManager {
            manager,
            metadata_source: None,
        });
    }

    let config = product_config().map_err(VelopackError::Other)?;
    let source = ProductHttpUpdateSource::new(&config.services.updates.base_url, &config.product);
    let manager = UpdateManager::new(source.clone(), Some(update_options(channel)), None)?;
    Ok(AppUpdateManager {
        manager,
        metadata_source: Some(source),
    })
}

fn update_options(channel: AppUpdateChannel) -> UpdateOptions {
    UpdateOptions {
        AllowVersionDowngrade: false,
        ExplicitChannel: Some(channel.as_str().to_string()),
        MaximumDeltasBeforeFallback: MAXIMUM_DELTAS_BEFORE_FULL_FALLBACK,
        ..UpdateOptions::default()
    }
}

fn update_source_override_from_env(
    get_env: impl FnOnce(&str) -> Result<String, std::env::VarError>,
) -> Option<String> {
    get_env(UPDATE_SOURCE_OVERRIDE_ENV)
        .ok()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
}

fn update_info_from_target(update: &UpdateInfo) -> AppUpdateInfo {
    let target = &update.TargetFullRelease;
    let notes = if target.NotesMarkdown.trim().is_empty() {
        None
    } else {
        Some(target.NotesMarkdown.clone())
    };
    let (size_bytes, download_kind) =
        if update.BaseRelease.is_some() && !update.DeltasToTarget.is_empty() {
            update
                .DeltasToTarget
                .iter()
                .try_fold(0_u64, |total, delta| total.checked_add(delta.Size))
                .map(|size| (size, AppUpdateDownloadKind::Delta))
                .unwrap_or((target.Size, AppUpdateDownloadKind::Full))
        } else {
            (target.Size, AppUpdateDownloadKind::Full)
        };

    AppUpdateInfo {
        version: target.Version.clone(),
        file_name: target.FileName.clone(),
        notes,
        size_bytes: Some(size_bytes),
        download_kind,
    }
}

fn unsupported_not_installed(
    channel: AppUpdateChannel,
    latest: Option<AppUpdateChannelLatest>,
) -> AppUpdateCheckResult {
    AppUpdateCheckResult::Unsupported {
        channel,
        current_version: None,
        latest,
        reason: AppUpdateUnsupportedReason::NotInstalled,
        message: "应用通过正式安装包安装后才能使用自动更新。".to_string(),
        requirement: neutral_update_requirement(),
    }
}

fn map_manager_init_error(
    channel: AppUpdateChannel,
    latest: Option<AppUpdateChannelLatest>,
    error: VelopackError,
) -> Result<AppUpdateCheckResult, String> {
    match error {
        VelopackError::NotInstalled(_) => Ok(unsupported_not_installed(channel, latest)),
        other => Err(format!("初始化更新器失败：{other}")),
    }
}

pub fn check_for_updates(
    state: &AppUpdaterState,
    channel: AppUpdateChannel,
) -> Result<AppUpdateCheckResult, String> {
    state.with_channel_check(channel, || check_for_updates_locked(state, channel))
}

fn check_for_updates_locked(
    state: &AppUpdaterState,
    channel: AppUpdateChannel,
) -> Result<AppUpdateCheckResult, String> {
    let update_manager = match manager(channel) {
        Ok(update_manager) => update_manager,
        Err(error) => {
            let latest = match fetch_product_release_feed_metadata(channel) {
                Ok(metadata) => metadata.latest,
                Err(metadata_error) => {
                    log::warn!("初始化更新器失败后拉取更新 feed 元数据也失败：{metadata_error}");
                    None
                }
            };
            return map_manager_init_error(channel, latest, error);
        }
    };

    let current_version = update_manager.manager.get_current_version_as_string();
    let update_check = update_manager.manager.check_for_updates();
    let metadata = update_manager.metadata();
    let latest = metadata.latest.clone();
    let policy = metadata.policy;

    match update_check {
        Ok(UpdateCheck::UpdateAvailable(update)) => {
            let requirement = update_requirement_from_policy(
                &policy,
                Some(&current_version),
                Some(&update.TargetFullRelease.Version),
            );
            let response = AppUpdateCheckResult::Available {
                channel,
                current_version,
                latest,
                update: update_info_from_target(&update),
                requirement,
            };
            state.remember_checked_update(PendingUpdate {
                channel,
                update: *update,
            })?;
            Ok(response)
        }
        Ok(UpdateCheck::NoUpdateAvailable | UpdateCheck::RemoteIsEmpty) => {
            let requirement = update_requirement_from_policy(&policy, Some(&current_version), None);
            state.clear_checked_update(channel)?;
            Ok(AppUpdateCheckResult::NotAvailable {
                channel,
                current_version,
                latest,
                requirement,
            })
        }
        Err(error) => Err(format!("检查更新失败：{error}")),
    }
}

pub async fn download_update<R: Runtime>(
    app: AppHandle<R>,
    state: &AppUpdaterState,
    channel: AppUpdateChannel,
    version: &str,
    file_name: &str,
) -> Result<AppUpdateInfo, String> {
    let pending_update = state.candidate_for_download(channel, version, file_name)?;

    let update_info = update_info_from_target(&pending_update.update);
    download_updates_on_velopack_worker(app.clone(), pending_update.clone()).await?;
    state.remember_downloaded_update(pending_update)?;
    let _ = app.emit(DOWNLOAD_PROGRESS_EVENT, 100_i16);

    Ok(update_info)
}

async fn download_updates_on_velopack_worker<R: Runtime>(
    app: AppHandle<R>,
    pending_update: PendingUpdate,
) -> Result<(), String> {
    let (progress_tx, progress_rx) = mpsc::channel::<i16>();
    let progress_app = app.clone();
    let progress_worker = std::thread::Builder::new()
        .name("touchai-velopack-progress".to_string())
        .spawn(move || {
            forward_download_progress(progress_rx, move |progress| {
                let _ = progress_app.emit(DOWNLOAD_PROGRESS_EVENT, progress);
            });
        });

    if let Err(error) = &progress_worker {
        log::warn!("启动更新进度转发任务失败，继续下载但不会显示实时进度：{error}");
    }

    let result = run_on_velopack_worker_async(move || {
        let manager = match manager(pending_update.channel) {
            Ok(manager) => manager,
            Err(VelopackError::NotInstalled(_)) => {
                return Err("当前运行方式暂不支持应用内更新".to_string())
            }
            Err(error) => return Err(format!("初始化更新器失败：{error}")),
        };

        manager
            .manager
            .download_updates(&pending_update.update, Some(progress_tx))
            .map_err(|error| format!("下载更新失败：{error}"))
    })
    .await;

    if let Ok(handle) = progress_worker {
        let _ = tauri::async_runtime::spawn_blocking(move || handle.join()).await;
    }

    result
}

async fn run_on_velopack_worker_async(
    task: impl FnOnce() -> Result<(), String> + Send + 'static,
) -> Result<(), String> {
    let (result_tx, result_rx) = tokio::sync::oneshot::channel();

    std::thread::Builder::new()
        .name("touchai-velopack-download".to_string())
        .stack_size(VELOPACK_WORKER_STACK_SIZE)
        .spawn(move || {
            let result = task();
            let _ = result_tx.send(result);
        })
        .map_err(|error| format!("启动更新下载任务失败：{error}"))?;

    result_rx
        .await
        .map_err(|_| "更新下载任务异常退出".to_string())?
}

fn clamp_download_progress(progress: i16) -> i16 {
    progress.clamp(0, 100)
}

fn forward_download_progress(progress_rx: mpsc::Receiver<i16>, mut emit_progress: impl FnMut(i16)) {
    while let Ok(progress) = progress_rx.recv() {
        emit_progress(clamp_download_progress(progress));
    }
}

pub async fn install_update(
    state: &AppUpdaterState,
    channel: AppUpdateChannel,
    version: &str,
    file_name: &str,
) -> Result<bool, String> {
    let pending_update = state.downloaded_for_install(channel, version, file_name)?;

    run_on_velopack_worker_async(move || {
        let manager = match manager(pending_update.channel) {
            Ok(manager) => manager,
            Err(VelopackError::NotInstalled(_)) => {
                return Err("当前运行方式暂不支持应用内更新".to_string())
            }
            Err(error) => return Err(format!("初始化更新器失败：{error}")),
        };

        manager
            .manager
            .wait_exit_then_apply_updates(pending_update.update, true, true, Vec::<String>::new())
            .map_err(|error| format!("安装更新失败：{error}"))
    })
    .await?;

    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::product_config::product_config_from_json;

    fn candidate(channel: AppUpdateChannel, version: &str) -> PendingUpdate {
        let mut update = UpdateInfo::default();
        update.TargetFullRelease.Version = version.to_string();
        update.TargetFullRelease.FileName = format!("TouchAI-{version}.nupkg");
        PendingUpdate { channel, update }
    }

    #[test]
    fn checked_candidates_are_isolated_by_channel_and_download_requires_identity() {
        let state = AppUpdaterState::default();
        state
            .remember_checked_update(candidate(AppUpdateChannel::Stable, "1.2.3"))
            .unwrap();
        state
            .remember_checked_update(candidate(AppUpdateChannel::Beta, "1.2.3"))
            .unwrap();
        state.clear_checked_update(AppUpdateChannel::Beta).unwrap();

        assert!(state
            .candidate_for_download(AppUpdateChannel::Stable, "1.2.3", "TouchAI-1.2.3.nupkg")
            .is_ok());
        assert!(state
            .candidate_for_download(AppUpdateChannel::Beta, "1.2.3", "TouchAI-1.2.3.nupkg")
            .is_err());
        assert!(state
            .candidate_for_download(AppUpdateChannel::Stable, "1.2.4", "TouchAI-1.2.3.nupkg")
            .is_err());
        assert!(state
            .candidate_for_download(AppUpdateChannel::Stable, "1.2.3", "other.nupkg")
            .is_err());
    }

    #[test]
    fn install_requires_the_version_and_channel_that_finished_downloading() {
        let state = AppUpdaterState::default();
        let stable = candidate(AppUpdateChannel::Stable, "1.2.3");
        state.remember_checked_update(stable.clone()).unwrap();
        assert!(state
            .downloaded_for_install(AppUpdateChannel::Stable, "1.2.3", "TouchAI-1.2.3.nupkg")
            .is_err());
        state.remember_downloaded_update(stable).unwrap();
        state
            .remember_checked_update(candidate(AppUpdateChannel::Beta, "1.2.3"))
            .unwrap();

        assert!(state
            .downloaded_for_install(AppUpdateChannel::Stable, "1.2.3", "TouchAI-1.2.3.nupkg")
            .is_ok());
        assert!(state
            .downloaded_for_install(AppUpdateChannel::Beta, "1.2.3", "TouchAI-1.2.3.nupkg")
            .is_err());
        assert!(state
            .downloaded_for_install(AppUpdateChannel::Stable, "1.2.4", "TouchAI-1.2.3.nupkg")
            .is_err());
        assert!(state
            .downloaded_for_install(AppUpdateChannel::Stable, "1.2.3", "other.nupkg")
            .is_err());
    }

    #[test]
    fn same_channel_checks_commit_in_request_order_without_blocking_other_channels() {
        let state = AppUpdaterState::default();
        let (first_entered_tx, first_entered_rx) = mpsc::channel();
        let (release_first_tx, release_first_rx) = mpsc::channel();
        let (second_started_tx, second_started_rx) = mpsc::channel();
        let (second_entered_tx, second_entered_rx) = mpsc::channel();

        let first_state = state.clone();
        let first = std::thread::spawn(move || {
            first_state.with_channel_check(AppUpdateChannel::Stable, || {
                first_entered_tx.send(()).unwrap();
                release_first_rx.recv().unwrap();
                first_state.remember_checked_update(candidate(AppUpdateChannel::Stable, "1.2.3"))
            })
        });
        first_entered_rx
            .recv_timeout(Duration::from_secs(1))
            .unwrap();

        let second_state = state.clone();
        let second = std::thread::spawn(move || {
            second_started_tx.send(()).unwrap();
            second_state.with_channel_check(AppUpdateChannel::Stable, || {
                second_entered_tx.send(()).unwrap();
                second_state.remember_checked_update(candidate(AppUpdateChannel::Stable, "1.2.4"))
            })
        });
        second_started_rx
            .recv_timeout(Duration::from_secs(1))
            .unwrap();

        state
            .with_channel_check(AppUpdateChannel::Beta, || {
                state.remember_checked_update(candidate(AppUpdateChannel::Beta, "1.2.3"))
            })
            .unwrap();
        assert!(second_entered_rx
            .recv_timeout(Duration::from_millis(100))
            .is_err());
        release_first_tx.send(()).unwrap();
        first.join().unwrap().unwrap();
        second.join().unwrap().unwrap();

        assert!(state
            .candidate_for_download(AppUpdateChannel::Stable, "1.2.4", "TouchAI-1.2.4.nupkg")
            .is_ok());
        assert!(state
            .candidate_for_download(AppUpdateChannel::Stable, "1.2.3", "TouchAI-1.2.3.nupkg")
            .is_err());
        assert!(state
            .candidate_for_download(AppUpdateChannel::Beta, "1.2.3", "TouchAI-1.2.3.nupkg")
            .is_ok());
    }

    #[test]
    fn reads_update_source_override_from_env() {
        let override_path = std::env::temp_dir()
            .join("touchai-local-updates")
            .display()
            .to_string();

        let source = update_source_override_from_env(|key| {
            assert_eq!(key, UPDATE_SOURCE_OVERRIDE_ENV);
            Ok(override_path.clone())
        });

        assert_eq!(source.as_deref(), Some(override_path.as_str()));
    }

    // The updater has to answer without a release feed when the app was not installed by a
    // package. Saying "unsupported, not installed" is what stops the UI offering an update it
    // could never apply.

    #[test]
    fn user_gets_a_neutral_requirement_when_no_policy_applies() {
        let requirement = neutral_update_requirement();

        assert!(!requirement.required);
        assert!(requirement.minimum_supported_version.is_none());
        assert!(requirement.target_satisfies_requirement);
    }

    #[test]
    fn user_is_told_the_app_must_be_installed_before_it_can_update() {
        let result = unsupported_not_installed(AppUpdateChannel::Stable, None);

        match result {
            AppUpdateCheckResult::Unsupported {
                channel, reason, ..
            } => {
                assert_eq!(channel, AppUpdateChannel::Stable);
                assert_eq!(reason, AppUpdateUnsupportedReason::NotInstalled);
            }
            other => panic!("expected an unsupported result, got {other:?}"),
        }
    }

    #[test]
    fn user_receives_localized_notes_through_the_native_update_result() {
        let latest: AppUpdateChannelLatest = serde_json::from_value(serde_json::json!({
            "version": "1.2.3",
            "tag": "v1.2.3",
            "releaseUrl": "https://example.com/releases/v1.2.3",
            "publishedAt": null,
            "prerelease": false,
            "releaseNotes": "Legacy notes",
            "releaseNotesByLocale": {"en-US": "Safer updates", "zh-CN": "更安全的更新"}
        }))
        .unwrap();
        let result = unsupported_not_installed(AppUpdateChannel::Stable, Some(latest));
        let serialized = serde_json::to_value(result).unwrap();
        assert_eq!(
            serialized["latest"]["releaseNotesByLocale"]["zh-CN"],
            "更安全的更新"
        );
        assert_eq!(serialized["latest"]["releaseNotes"], "Legacy notes");
    }

    #[test]
    fn user_keeps_the_latest_channel_information_on_an_unsupported_result() {
        let latest = AppUpdateChannelLatest {
            version: "9.9.9".to_string(),
            tag: "v9.9.9".to_string(),
            release_url: "https://example.com/releases/v9.9.9".to_string(),
            published_at: None,
            prerelease: false,
            release_notes: None,
            release_notes_by_locale: BTreeMap::new(),
            release_history: Vec::new(),
            downloads: Vec::new(),
        };

        let result = unsupported_not_installed(AppUpdateChannel::Stable, Some(latest.clone()));

        match result {
            AppUpdateCheckResult::Unsupported {
                latest: Some(latest),
                ..
            } => {
                assert_eq!(latest.version, "9.9.9");
            }
            other => panic!("expected the latest channel information, got {other:?}"),
        }
    }

    #[test]
    fn user_gets_a_not_installed_error_mapped_to_unsupported_rather_than_failing() {
        let error = VelopackError::NotInstalled("no package".to_string());

        let result = map_manager_init_error(AppUpdateChannel::Stable, None, error)
            .expect("a not-installed app is a supported answer");

        assert!(matches!(result, AppUpdateCheckResult::Unsupported { .. }));
    }

    #[test]
    fn maps_not_installed_to_unsupported_result() {
        let latest = Some(AppUpdateChannelLatest {
            version: "0.2.1-beta.1".to_string(),
            tag: "v0.2.1-beta.1".to_string(),
            release_url: "https://github.com/TouchAI-org/TouchAI/releases/tag/v0.2.1-beta.1"
                .to_string(),
            published_at: Some("2026-05-24T00:00:00.000Z".to_string()),
            prerelease: true,
            release_notes: Some("Security fixes".to_string()),
            release_notes_by_locale: BTreeMap::new(),
            release_history: Vec::new(),
            downloads: vec![AppUpdateDownload {
                kind: "installer".to_string(),
                name: "TouchAI-beta-0.2.1-beta.1-windows.msi".to_string(),
                url: "https://updates.touch-ai.org/touchai-app/v1/TouchAI-beta-0.2.1-beta.1-windows.msi".to_string(),
                size_bytes: Some(12_000_000),
            }],
        });
        let result = map_manager_init_error(
            AppUpdateChannel::Beta,
            latest.clone(),
            VelopackError::NotInstalled("missing manifest".to_string()),
        )
        .expect("unsupported result");

        assert_eq!(
            result,
            unsupported_not_installed(AppUpdateChannel::Beta, latest)
        );
    }

    #[test]
    fn user_gets_delta_updates_with_the_explicit_channel_and_no_downgrade() {
        let options = update_options(AppUpdateChannel::Nightly);

        assert_eq!(options.ExplicitChannel.as_deref(), Some("nightly"));
        assert_eq!(
            options.MaximumDeltasBeforeFallback,
            MAXIMUM_DELTAS_BEFORE_FULL_FALLBACK
        );
        assert!(!options.AllowVersionDowngrade);
    }

    fn velopack_asset(kind: &str, file_name: &str, size: u64) -> VelopackAsset {
        VelopackAsset {
            Type: kind.to_string(),
            FileName: file_name.to_string(),
            Size: size,
            ..VelopackAsset::default()
        }
    }

    #[test]
    fn user_sees_the_total_delta_transfer_size_when_patches_are_required() {
        let mut update = UpdateInfo::default();
        update.TargetFullRelease = velopack_asset(
            "Full",
            "TouchAI-beta-1.3.0-beta.5-windows-full.nupkg",
            30_780_835,
        );
        update.BaseRelease = Some(velopack_asset(
            "Full",
            "TouchAI-beta-1.3.0-beta.4-windows-full.nupkg",
            30_209_024,
        ));
        update.DeltasToTarget = vec![
            velopack_asset("Delta", "beta.5-delta-a.nupkg", 2_000_000),
            velopack_asset("Delta", "beta.5-delta-b.nupkg", 17_900_023),
        ];

        let info = update_info_from_target(&update);

        assert_eq!(info.size_bytes, Some(19_900_023));
        assert_eq!(info.download_kind, AppUpdateDownloadKind::Delta);
    }

    #[test]
    fn user_sees_the_full_transfer_size_when_no_delta_is_available() {
        let mut update = UpdateInfo::default();
        update.TargetFullRelease = velopack_asset(
            "Full",
            "TouchAI-beta-1.3.0-beta.5-windows-full.nupkg",
            30_780_835,
        );

        let info = update_info_from_target(&update);

        assert_eq!(info.size_bytes, Some(30_780_835));
        assert_eq!(info.download_kind, AppUpdateDownloadKind::Full);
    }

    #[test]
    fn user_sees_the_full_transfer_size_when_delta_sizes_overflow() {
        let mut update = UpdateInfo::default();
        update.TargetFullRelease = velopack_asset(
            "Full",
            "TouchAI-beta-1.3.0-beta.5-windows-full.nupkg",
            30_780_835,
        );
        update.BaseRelease = Some(velopack_asset(
            "Full",
            "TouchAI-beta-1.3.0-beta.4-windows-full.nupkg",
            30_209_024,
        ));
        update.DeltasToTarget = vec![
            velopack_asset("Delta", "beta.5-delta-a.nupkg", u64::MAX),
            velopack_asset("Delta", "beta.5-delta-b.nupkg", 1),
        ];

        let info = update_info_from_target(&update);

        assert_eq!(info.size_bytes, Some(30_780_835));
        assert_eq!(info.download_kind, AppUpdateDownloadKind::Full);
    }

    #[test]
    fn parses_embedded_product_update_config() {
        let config = product_config_from_json(PRODUCT_CONFIG_JSON).expect("product config");

        assert!(!config.product.trim().is_empty());
        assert!(!config.display_name.trim().is_empty());
        assert!(!config.identifier.trim().is_empty());
        assert!(!config.packaging.main_exe.trim().is_empty());
        assert!(config.repository.url.starts_with("https://"));
        assert!(config.services.updates.base_url.starts_with("https://"));
        assert!(config.services.updates.channels.contains_key("stable"));
        assert!(config.services.updates.channels.contains_key("beta"));
        assert!(config.services.updates.channels.contains_key("nightly"));
    }

    #[test]
    fn builds_release_feed_url_from_product_config() {
        let config = product_config_from_json(PRODUCT_CONFIG_JSON).expect("product config");

        let url = release_feed_url_from_config(&config, AppUpdateChannel::Beta).expect("feed url");
        let expected_url = format!(
            "{}/releases.{}.json",
            config.services.updates.base_url.trim_end_matches('/'),
            AppUpdateChannel::Beta.as_str()
        );

        assert_eq!(url, expected_url);
    }

    #[test]
    fn parses_product_release_feed_for_expected_product_and_channel() {
        let config = product_config_from_json(PRODUCT_CONFIG_JSON).expect("product config");
        let latest = serde_json::json!({
            "version": "0.2.1",
            "tag": "v0.2.1",
            "releaseUrl": format!("{}/releases/tag/v0.2.1", config.repository.url),
            "publishedAt": "2026-05-24T00:00:00.000Z",
            "prerelease": false,
            "releaseNotes": "Bug fixes",
            "downloads": [
                {
                    "kind": "installer",
                    "name": "TouchAI-0.2.1-windows.msi",
                    "url": format!("{}/TouchAI-0.2.1-windows.msi", config.services.updates.base_url),
                    "sizeBytes": 12000000
                }
            ]
        });
        let body = serde_json::json!({
            "Assets": [
                {
                    "PackageId": config.identifier,
                    "Version": "0.2.1",
                    "Type": "Full",
                    "FileName": "TouchAI-0.2.1-windows-full.nupkg",
                    "SHA1": "",
                    "SHA256": "",
                    "Size": 42,
                    "NotesMarkdown": "Bug fixes",
                    "NotesHtml": ""
                }
            ],
            "SchemaVersion": 1,
            "Product": config.product,
            "DisplayName": config.display_name,
            "Channel": AppUpdateChannel::Stable.as_str(),
            "GeneratedAt": "2026-05-24T00:00:00.000Z",
            "Latest": latest,
            "History": [
                {
                    "version": "0.2.0",
                    "publishedAt": "2026-05-23T00:00:00.000Z",
                    "releaseNotes": "Previous release",
                    "releaseNotesByLocale": {
                        "en-US": "Previous release",
                        "zh-CN": "上一个版本"
                    }
                }
            ],
            "Policy": {
                "minimumSupportedVersion": "0.2.1",
                "requiredSeverity": "critical",
                "requiredReason": "Security update required"
            }
        })
        .to_string();

        let feed = parse_product_release_feed(&body, &config.product, AppUpdateChannel::Stable)
            .expect("release feed");
        let policy = feed.metadata.policy;

        assert_eq!(
            feed.metadata.latest,
            Some(AppUpdateChannelLatest {
                version: "0.2.1".to_string(),
                tag: "v0.2.1".to_string(),
                release_url: format!("{}/releases/tag/v0.2.1", config.repository.url),
                published_at: Some("2026-05-24T00:00:00.000Z".to_string()),
                prerelease: false,
                release_notes: Some("Bug fixes".to_string()),
                release_notes_by_locale: BTreeMap::new(),
                release_history: vec![AppUpdateReleaseHistoryEntry {
                    version: "0.2.0".to_string(),
                    published_at: Some("2026-05-23T00:00:00.000Z".to_string()),
                    release_notes: Some("Previous release".to_string()),
                    release_notes_by_locale: BTreeMap::from([
                        ("en-US".to_string(), "Previous release".to_string()),
                        ("zh-CN".to_string(), "上一个版本".to_string()),
                    ]),
                }],
                downloads: vec![AppUpdateDownload {
                    kind: "installer".to_string(),
                    name: "TouchAI-0.2.1-windows.msi".to_string(),
                    url: format!(
                        "{}/TouchAI-0.2.1-windows.msi",
                        config.services.updates.base_url
                    ),
                    size_bytes: Some(12_000_000),
                }],
            })
        );
        assert_eq!(feed.feed.Assets.len(), 1);
        assert_eq!(
            feed.feed.Assets[0].FileName,
            "TouchAI-0.2.1-windows-full.nupkg"
        );
        assert_eq!(policy.minimum_supported_version.as_deref(), Some("0.2.1"));
        assert_eq!(policy.required_severity.as_deref(), Some("critical"));
        assert_eq!(
            policy.required_reason.as_deref(),
            Some("Security update required")
        );
    }

    #[test]
    fn rejects_product_release_feed_for_wrong_channel() {
        let config = product_config_from_json(PRODUCT_CONFIG_JSON).expect("product config");
        let body = serde_json::json!({
            "Assets": [],
            "SchemaVersion": 1,
            "Product": config.product,
            "DisplayName": config.display_name,
            "Channel": AppUpdateChannel::Nightly.as_str(),
            "GeneratedAt": "2026-05-24T00:00:00.000Z",
            "Latest": null,
            "Policy": {
                "minimumSupportedVersion": null,
                "requiredSeverity": null,
                "requiredReason": null
            }
        })
        .to_string();

        let error = parse_product_release_feed(&body, &config.product, AppUpdateChannel::Stable)
            .expect_err("wrong channel must be rejected");

        assert!(error.contains("channel"));
    }

    #[test]
    fn marks_update_required_when_current_version_is_below_minimum() {
        let policy = ProductUpdatePolicy {
            minimum_supported_version: Some("0.2.1".to_string()),
            required_severity: Some("critical".to_string()),
            required_reason: Some("Security update required".to_string()),
        };

        let requirement = update_requirement_from_policy(&policy, Some("0.2.0"), Some("0.2.1"));

        assert_eq!(
            requirement,
            AppUpdateRequirement {
                required: true,
                minimum_supported_version: Some("0.2.1".to_string()),
                required_severity: Some("critical".to_string()),
                required_reason: Some("Security update required".to_string()),
                target_satisfies_requirement: true,
            }
        );
    }

    #[test]
    fn marks_required_update_unsatisfied_when_no_target_reaches_minimum() {
        let policy = ProductUpdatePolicy {
            minimum_supported_version: Some("0.2.1".to_string()),
            required_severity: Some("security".to_string()),
            required_reason: Some("Upgrade required".to_string()),
        };

        let requirement = update_requirement_from_policy(&policy, Some("0.2.0"), Some("0.2.0"));

        assert!(requirement.required);
        assert!(!requirement.target_satisfies_requirement);
    }

    #[test]
    fn treats_missing_or_invalid_minimum_version_as_optional() {
        let policy = ProductUpdatePolicy {
            minimum_supported_version: Some("not-a-version".to_string()),
            required_severity: Some("critical".to_string()),
            required_reason: Some("Ignored because version is invalid".to_string()),
        };

        let requirement = update_requirement_from_policy(&policy, Some("0.2.0"), None);

        assert!(!requirement.required);
        assert!(requirement.target_satisfies_requirement);
        assert_eq!(
            requirement.minimum_supported_version.as_deref(),
            Some("not-a-version")
        );
    }

    #[test]
    fn compares_semver_prereleases_before_final_releases() {
        assert!(version_is_at_least("0.2.0", "0.2.0-beta.1"));
        assert!(!version_is_at_least("0.2.0-beta.1", "0.2.0"));
        assert!(version_is_less_than("0.2.0-nightly.1", "0.2.0-beta.1"));
    }

    #[test]
    fn user_sees_later_beta_builds_as_newer_than_earlier_betas() {
        assert!(version_is_less_than("1.0.0-beta.8", "1.0.0-beta.9"));
        assert!(version_is_less_than("1.0.0-beta.9", "1.0.0-beta.10"));
        assert!(version_is_less_than("1.0.0-beta.10", "1.0.0-beta.11"));
        assert!(version_is_less_than("1.0.0-beta.11", "1.0.0"));
    }

    #[test]
    fn velopack_async_worker_uses_large_stack() {
        let result = tauri::async_runtime::block_on(run_on_velopack_worker_async(|| {
            const BUFFER_SIZE: usize = 2 * 1024 * 1024;
            let mut buffer = [0_u8; BUFFER_SIZE];
            buffer[0] = 1;
            buffer[BUFFER_SIZE - 1] = 2;
            std::hint::black_box(&mut buffer);
            assert_eq!(buffer[0] + buffer[BUFFER_SIZE - 1], 3);
            Ok(())
        }));

        assert!(result.is_ok());
    }

    #[test]
    fn forwards_download_progress_updates_in_order() {
        use std::sync::{mpsc, Arc, Mutex};

        let (progress_tx, progress_rx) = mpsc::channel();
        let forwarded = Arc::new(Mutex::new(Vec::new()));
        let forwarded_clone = Arc::clone(&forwarded);
        let handle = std::thread::spawn(move || {
            forward_download_progress(progress_rx, move |progress| {
                forwarded_clone
                    .lock()
                    .expect("forwarded lock")
                    .push(progress);
            });
        });

        progress_tx.send(-5).expect("send progress");
        progress_tx.send(42).expect("send progress");
        progress_tx.send(120).expect("send progress");
        drop(progress_tx);

        handle.join().expect("progress forwarder joins");

        assert_eq!(*forwarded.lock().expect("forwarded lock"), vec![0, 42, 100]);
    }
}
