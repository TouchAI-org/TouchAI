use super::*;

pub(super) fn is_settings(part: StoragePart) -> bool {
    matches!(
        part,
        StoragePart::Settings
            | StoragePart::Preferences
            | StoragePart::Models
            | StoragePart::ToolSettings
            | StoragePart::BrowserPreferences
    )
}

pub(super) fn cleanup_protection_error(part: StoragePart) -> Option<&'static str> {
    if is_settings(part) {
        Some("storage_settings_protected")
    } else if part == StoragePart::SystemSkills {
        Some("storage_system_skills_protected")
    } else {
        None
    }
}

pub(super) fn is_system_skill(root: &Path, path: &Path) -> bool {
    root.file_name()
        .is_some_and(|name| name.to_string_lossy().eq_ignore_ascii_case("skills"))
        && path.strip_prefix(root).is_ok_and(|relative| {
            relative.components().next().is_some_and(|component| {
                component
                    .as_os_str()
                    .to_string_lossy()
                    .eq_ignore_ascii_case(".system")
            })
        })
}

pub(super) fn parent(part: StoragePart) -> Option<StoragePart> {
    match part {
        StoragePart::CuaDriver
        | StoragePart::AgentDesktopDriver
        | StoragePart::LegacyDrivers
        | StoragePart::RetiredDrivers => Some(StoragePart::Drivers),
        StoragePart::Preferences | StoragePart::Models | StoragePart::ToolSettings => {
            Some(StoragePart::Settings)
        }
        StoragePart::ModelUsage | StoragePart::SearchUsage => Some(StoragePart::Usage),
        _ => None,
    }
}

pub(super) fn belongs_to(category: StorageCategory, part: StoragePart) -> bool {
    parts(category).contains(&part)
}

pub(super) fn includes(selected: StoragePart, actual: StoragePart) -> bool {
    selected == actual || parent(actual).is_some_and(|ancestor| includes(selected, ancestor))
}

pub(super) fn parts(category: StorageCategory) -> &'static [StoragePart] {
    use StoragePart::*;
    match category {
        StorageCategory::Attachments => &[Images, Documents, Originals],
        StorageCategory::Clipboard => &[Referenced, Unreferenced],
        StorageCategory::Temporary => &[Screenshots, TemporaryFiles],
        StorageCategory::Recordings => &[CuaRecordings, AgentDesktopRecordings, OtherRecordings],
        StorageCategory::Assets => &[
            Fonts,
            Drivers,
            CuaDriver,
            AgentDesktopDriver,
            LegacyDrivers,
            RetiredDrivers,
            ToolBinaries,
            Skills,
            SystemSkills,
            OtherResources,
        ],
        StorageCategory::Logs => &[Activity, Crashes],
        StorageCategory::Database => &[
            Settings,
            Preferences,
            Models,
            ToolSettings,
            Sessions,
            Turns,
            Usage,
            ModelUsage,
            SearchUsage,
        ],
        StorageCategory::Browser => &[
            BrowserCache,
            BrowserSiteData,
            BrowserHistory,
            BrowserPreferences,
        ],
        StorageCategory::Thumbnails => &[],
    }
}

pub(super) fn leaf(entry: &Entry) -> Option<StoragePart> {
    use StoragePart::*;
    let relative = entry.path.strip_prefix(&entry.root).ok()?;
    let names = relative
        .components()
        .map(|component| lowercase_name(component.as_os_str()));
    let root = lowercase_name(entry.root.file_name()?);
    let contains = |name: &str| names.clone().any(|component| component == name);
    Some(match entry.category {
        StorageCategory::Attachments => {
            if root == "originals" {
                Originals
            } else if names.clone().next().is_some_and(|name| name == "images") {
                Images
            } else {
                Documents
            }
        }
        StorageCategory::Clipboard => {
            if entry.protected {
                Referenced
            } else {
                Unreferenced
            }
        }
        StorageCategory::Temporary => {
            if names
                .clone()
                .next_back()
                .is_some_and(|name| name.starts_with("browser-screenshot-"))
            {
                Screenshots
            } else {
                TemporaryFiles
            }
        }
        StorageCategory::Recordings => {
            if root == "cua-driver" || contains("cua-driver") {
                CuaRecordings
            } else if root == "agent-desktop" || contains("agent-desktop") {
                AgentDesktopRecordings
            } else {
                OtherRecordings
            }
        }
        StorageCategory::Assets => {
            if is_system_skill(&entry.root, &entry.path) {
                SystemSkills
            } else if entry.retired_driver {
                RetiredDrivers
            } else if root == "skills" {
                Skills
            } else if root == "cua-driver" {
                CuaDriver
            } else if root == "agent-desktop" {
                AgentDesktopDriver
            } else if root == "computer-use" {
                LegacyDrivers
            } else if root == "computer-use-drivers"
                || relative.starts_with("bin/computer-use-drivers")
            {
                if contains("cua-driver") {
                    CuaDriver
                } else if contains("agent-desktop") {
                    AgentDesktopDriver
                } else {
                    LegacyDrivers
                }
            } else if names.clone().next().is_some_and(|name| name == "font") {
                Fonts
            } else if names.clone().next().is_some_and(|name| name == "bin") {
                ToolBinaries
            } else {
                OtherResources
            }
        }
        StorageCategory::Logs => {
            if contains("crashes") {
                Crashes
            } else {
                Activity
            }
        }
        StorageCategory::Browser => {
            if names.clone().chain(std::iter::once(root)).any(|name| {
                matches!(
                    name.as_ref(),
                    "cache"
                        | "code cache"
                        | "gpucache"
                        | "shadercache"
                        | "grshadercache"
                        | "dawncache"
                        | "dawngraphitecache"
                        | "dawnwebgpucache"
                )
            }) {
                BrowserCache
            } else if names.clone().any(|name| {
                matches!(
                    name.as_ref(),
                    "cookies"
                        | "cookies-journal"
                        | "login data"
                        | "login data-journal"
                        | "login data for account"
                        | "login data for account-journal"
                        | "local storage"
                        | "session storage"
                        | "indexeddb"
                        | "service worker"
                        | "webstorage"
                        | "storage"
                        | "file system"
                )
            }) {
                BrowserSiteData
            } else if names.clone().any(|name| {
                matches!(
                    name.as_ref(),
                    "history"
                        | "history-journal"
                        | "history-wal"
                        | "history-shm"
                        | "visited links"
                        | "top sites"
                        | "top sites-journal"
                        | "sessions"
                )
            }) {
                BrowserHistory
            } else {
                BrowserPreferences
            }
        }
        StorageCategory::Database | StorageCategory::Thumbnails => return None,
    })
}

fn lowercase_name(name: &std::ffi::OsStr) -> std::borrow::Cow<'_, str> {
    let name = name.to_string_lossy();
    if name
        .bytes()
        .all(|byte| byte.is_ascii() && !byte.is_ascii_uppercase())
    {
        name
    } else {
        std::borrow::Cow::Owned(name.to_lowercase())
    }
}

pub(super) fn age_range(modified: SystemTime, now: SystemTime) -> StorageAgeRange {
    let days = now.duration_since(modified).unwrap_or_default().as_secs() / 86_400;
    match days {
        0..=6 => StorageAgeRange::Last7Days,
        7..=29 => StorageAgeRange::Days7To30,
        30..=89 => StorageAgeRange::Days30To90,
        _ => StorageAgeRange::OlderThan90,
    }
}
