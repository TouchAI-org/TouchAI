use super::TrayMenuLanguage;
#[cfg(windows)]
use super::{NativeTrayMenu, TrayStatusRuntime};
use serde::Deserialize;
use std::sync::LazyLock;
#[cfg(windows)]
use tauri::{AppHandle, Manager, Runtime};
#[cfg(windows)]
use windows::Win32::Globalization::GetUserDefaultUILanguage;

impl TrayMenuLanguage {
    #[cfg(windows)]
    fn system() -> Self {
        // PRIMARYLANGID covers all Chinese sublanguages, like the first-launch locale resolver.
        if unsafe { GetUserDefaultUILanguage() } & 0x3ff == 0x04 {
            Self::Chinese
        } else {
            Self::English
        }
    }

    pub(super) fn labels(self) -> [&'static str; 3] {
        #[derive(Deserialize)]
        struct Labels {
            #[serde(rename = "tray.show")]
            show: String,
            #[serde(rename = "tray.settings")]
            settings: String,
            #[serde(rename = "tray.exit")]
            exit: String,
        }
        #[derive(Deserialize)]
        struct Catalog {
            #[serde(rename = "zh-CN")]
            chinese: Labels,
            #[serde(rename = "en-US")]
            english: Labels,
        }
        static CATALOG: LazyLock<Catalog> = LazyLock::new(|| {
            serde_json::from_str(include_str!("../../../../../src/i18n/trayMessages.json"))
                .expect("bundled tray translations")
        });
        let labels = match self {
            Self::Chinese => &CATALOG.chinese,
            Self::English => &CATALOG.english,
        };
        [&labels.show, &labels.settings, &labels.exit]
    }
}

#[cfg(windows)]
impl TrayStatusRuntime {
    pub(crate) fn initialize_language(&self, saved: Option<&str>) {
        let initial = match saved {
            None => TrayMenuLanguage::system(),
            Some("en-US") => TrayMenuLanguage::English,
            _ => TrayMenuLanguage::Chinese,
        };
        self.language
            .lock()
            .expect("tray language poisoned")
            .get_or_insert(initial);
    }

    pub(super) fn menu_language(&self) -> TrayMenuLanguage {
        self.language
            .lock()
            .expect("tray language poisoned")
            .unwrap_or_else(TrayMenuLanguage::system)
    }
}

#[cfg(windows)]
pub(crate) fn set_tray_menu_language<R: Runtime>(
    app: &AppHandle<R>,
    language: TrayMenuLanguage,
) -> tauri::Result<()> {
    let runtime = app.state::<TrayStatusRuntime>();
    if runtime.menu_language() != language {
        if let Some(native) = app.try_state::<NativeTrayMenu<R>>() {
            for (item, label) in native.commands.iter().zip(language.labels()) {
                item.set_text(label)?;
            }
        }
    }
    *runtime.language.lock().expect("tray language poisoned") = Some(language);
    Ok(())
}
