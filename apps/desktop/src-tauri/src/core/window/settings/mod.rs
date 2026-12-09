// Copyright (c) 2026. 千诚. Licensed under GPL v3.

//! 设置窗口管理逻辑。

use tauri::{AppHandle, Emitter, Manager, Runtime, WebviewUrl, WebviewWindowBuilder};

pub const SETTINGS_WINDOW_SHADOW_GUTTER: f64 = crate::core::window::WINDOW_SHADOW_GUTTER;
pub const SETTINGS_WINDOW_CONTENT_WIDTH: f64 = 1120.0;
pub const SETTINGS_WINDOW_CONTENT_HEIGHT: f64 = 700.0;
pub const SETTINGS_WINDOW_MIN_CONTENT_WIDTH: f64 = 920.0;
pub const SETTINGS_WINDOW_MIN_CONTENT_HEIGHT: f64 = 560.0;
pub const SETTINGS_WINDOW_WIDTH: f64 =
    SETTINGS_WINDOW_CONTENT_WIDTH + SETTINGS_WINDOW_SHADOW_GUTTER * 2.0;
pub const SETTINGS_WINDOW_HEIGHT: f64 =
    SETTINGS_WINDOW_CONTENT_HEIGHT + SETTINGS_WINDOW_SHADOW_GUTTER * 2.0;
pub const SETTINGS_WINDOW_MIN_WIDTH: f64 =
    SETTINGS_WINDOW_MIN_CONTENT_WIDTH + SETTINGS_WINDOW_SHADOW_GUTTER * 2.0;
pub const SETTINGS_WINDOW_MIN_HEIGHT: f64 =
    SETTINGS_WINDOW_MIN_CONTENT_HEIGHT + SETTINGS_WINDOW_SHADOW_GUTTER * 2.0;
const SETTINGS_WINDOW_ROUTE: &str = "#/settings";

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum ModelSettingsTarget {
    Models,
    DefaultModel,
}

fn settings_route(updates: bool, target: Option<ModelSettingsTarget>) -> &'static str {
    match target {
        Some(ModelSettingsTarget::Models) => "#/settings?section=models",
        Some(ModelSettingsTarget::DefaultModel) => "#/settings?section=default-model",
        None if updates => "#/settings?section=updates",
        None => SETTINGS_WINDOW_ROUTE,
    }
}

pub async fn build_settings_window<R: Runtime>(app: &AppHandle<R>) -> Result<(), String> {
    build_settings_window_at(app, false, None).await
}

pub async fn build_update_settings_window<R: Runtime>(app: &AppHandle<R>) -> Result<(), String> {
    build_settings_window_at(app, true, None).await
}

pub async fn build_model_settings_window<R: Runtime>(
    app: &AppHandle<R>,
    target: ModelSettingsTarget,
) -> Result<(), String> {
    build_settings_window_at(app, false, Some(target)).await
}

async fn build_settings_window_at<R: Runtime>(
    app: &AppHandle<R>,
    updates: bool,
    target: Option<ModelSettingsTarget>,
) -> Result<(), String> {
    if app.get_webview_window("settings").is_some() {
        return show_settings_window_at(app, updates, target);
    }

    let mut builder = WebviewWindowBuilder::new(
        app,
        "settings",
        WebviewUrl::App(settings_route(updates, target).parse().unwrap()),
    )
    .title("TouchAI - 设置")
    .inner_size(SETTINGS_WINDOW_WIDTH, SETTINGS_WINDOW_HEIGHT)
    .min_inner_size(SETTINGS_WINDOW_MIN_WIDTH, SETTINGS_WINDOW_MIN_HEIGHT)
    .resizable(true)
    .decorations(false)
    .shadow(false)
    .transparent(true)
    .center();

    if let Some(browser_args) = crate::core::system::runtime::webview_additional_browser_args() {
        builder = builder.additional_browser_args(&browser_args);
    }

    let window = builder.build().map_err(|e| e.to_string())?;

    crate::core::window::webview_defaults::apply_webview_runtime_defaults(&window)?;

    Ok(())
}

pub(crate) fn show_settings_window<R: Runtime>(
    app: &AppHandle<R>,
    show_updates: bool,
) -> Result<(), String> {
    show_settings_window_at(app, show_updates, None)
}

pub(crate) fn show_model_settings_window<R: Runtime>(
    app: &AppHandle<R>,
    target: ModelSettingsTarget,
) -> Result<(), String> {
    show_settings_window_at(app, false, Some(target))
}

fn show_settings_window_at<R: Runtime>(
    app: &AppHandle<R>,
    show_updates: bool,
    target: Option<ModelSettingsTarget>,
) -> Result<(), String> {
    let settings_window = app
        .get_webview_window("settings")
        .ok_or_else(|| "Settings window is not available".to_string())?;
    if crate::core::window::webview_recovery::defer_show_if_recovering(
        &settings_window,
        target.map_or(
            crate::core::window::webview_recovery::ShowIntent::Settings { show_updates },
            crate::core::window::webview_recovery::ShowIntent::SettingsModels,
        ),
    ) {
        return Ok(());
    }

    settings_window.unminimize().map_err(|e| e.to_string())?;
    settings_window.show().map_err(|e| e.to_string())?;
    settings_window.set_focus().map_err(|e| e.to_string())?;
    settings_window
        .emit("settings-window-opened", ())
        .map_err(|e| e.to_string())?;
    if show_updates {
        settings_window
            .emit("settings-show-updates", ())
            .map_err(|e| e.to_string())?;
    }
    if let Some(target) = target {
        settings_window
            .emit("settings-show-models", target)
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    #[test]
    fn user_requests_model_setup_when_settings_is_cold_then_the_route_keeps_the_destination() {
        use super::{settings_route, ModelSettingsTarget};
        for (target, section) in [
            (ModelSettingsTarget::Models, "models"),
            (ModelSettingsTarget::DefaultModel, "default-model"),
        ] {
            assert_eq!(
                settings_route(false, Some(target)),
                format!("#/settings?section={section}")
            );
            assert_eq!(serde_json::to_value(target).unwrap(), section);
            assert_eq!(
                serde_json::from_value::<ModelSettingsTarget>(serde_json::json!(section)).unwrap(),
                target
            );
        }
        assert_eq!(settings_route(false, None), "#/settings");
        assert_eq!(settings_route(true, None), "#/settings?section=updates");
    }

    use super::{
        SETTINGS_WINDOW_CONTENT_HEIGHT, SETTINGS_WINDOW_CONTENT_WIDTH, SETTINGS_WINDOW_HEIGHT,
        SETTINGS_WINDOW_MIN_CONTENT_HEIGHT, SETTINGS_WINDOW_MIN_CONTENT_WIDTH,
        SETTINGS_WINDOW_MIN_HEIGHT, SETTINGS_WINDOW_MIN_WIDTH, SETTINGS_WINDOW_ROUTE,
        SETTINGS_WINDOW_SHADOW_GUTTER, SETTINGS_WINDOW_WIDTH,
    };

    #[test]
    fn settings_window_opens_with_room_for_the_system_settings_layout() {
        assert_eq!(SETTINGS_WINDOW_CONTENT_WIDTH, 1120.0);
        assert_eq!(SETTINGS_WINDOW_CONTENT_HEIGHT, 700.0);
        assert_eq!(
            SETTINGS_WINDOW_WIDTH,
            SETTINGS_WINDOW_CONTENT_WIDTH + SETTINGS_WINDOW_SHADOW_GUTTER * 2.0
        );
        assert_eq!(
            SETTINGS_WINDOW_HEIGHT,
            SETTINGS_WINDOW_CONTENT_HEIGHT + SETTINGS_WINDOW_SHADOW_GUTTER * 2.0
        );
    }

    #[test]
    fn settings_window_min_size_allows_resizing_without_cramping_the_content() {
        assert_eq!(SETTINGS_WINDOW_MIN_CONTENT_WIDTH, 920.0);
        assert_eq!(SETTINGS_WINDOW_MIN_CONTENT_HEIGHT, 560.0);
        assert_eq!(
            SETTINGS_WINDOW_MIN_WIDTH,
            SETTINGS_WINDOW_MIN_CONTENT_WIDTH + SETTINGS_WINDOW_SHADOW_GUTTER * 2.0
        );
        assert_eq!(
            SETTINGS_WINDOW_MIN_HEIGHT,
            SETTINGS_WINDOW_MIN_CONTENT_HEIGHT + SETTINGS_WINDOW_SHADOW_GUTTER * 2.0
        );
        assert!(SETTINGS_WINDOW_MIN_WIDTH < SETTINGS_WINDOW_WIDTH);
        assert!(SETTINGS_WINDOW_MIN_HEIGHT < SETTINGS_WINDOW_HEIGHT);
    }

    #[test]
    fn settings_window_uses_hash_route_for_dev_and_packaged_builds() {
        assert_eq!(SETTINGS_WINDOW_ROUTE, "#/settings");
    }
}
