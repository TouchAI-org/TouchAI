use super::*;
use sha2::{Digest, Sha256};

fn seed_skills(root: &Path) -> (Vec<PathBuf>, Vec<PathBuf>) {
    let system = [
        ".system/browser/SKILL.md",
        ".system/browser/scripts/run.js",
        ".system/.attachment-alias-preserved",
        ".system/browser/cua-driver/0.1.0/driver.exe",
        ".system/browser/cua-driver/current.json",
    ]
    .map(|name| root.join("skills").join(name));
    let installed = ["calendar/SKILL.md", "calendar/references/guide.md"]
        .map(|name| root.join("skills").join(name));
    for path in system.iter().chain(&installed) {
        fs::create_dir_all(path.parent().expect("skill parent")).expect("skill directory");
        let contents = if path.file_name().is_some_and(|name| name == "current.json") {
            br#"{"version":"1.0.0"}"#.to_vec()
        } else {
            vec![7; 8192]
        };
        fs::write(path, contents).expect("skill contents");
        old(path);
    }
    (system.to_vec(), installed.to_vec())
}

#[tokio::test]
async fn user_given_system_and_installed_skills_when_scanning_then_only_installed_skills_are_cleanup_choices(
) {
    let (root, database, storage) = fixture().await;
    let (system, installed) = seed_skills(root.path());
    let summary = storage.scan(Vec::new()).await.expect("storage summary");
    let assets = summary
        .categories
        .iter()
        .find(|category| category.id == StorageCategory::Assets)
        .expect("resource usage");
    let skills = assets
        .parts
        .iter()
        .find(|part| part.id == StoragePart::Skills)
        .expect("installed skill usage");
    assert_eq!(skills.file_count, installed.len());
    assert_eq!(assets.file_count, system.len() + installed.len());
    assert!(assets.bytes > skills.bytes);
    let protected = assets
        .parts
        .iter()
        .find(|part| part.id == StoragePart::SystemSkills)
        .expect("system skill accounting");
    assert_eq!(protected.file_count, system.len());
    assert_eq!(protected.bytes + skills.bytes, assets.bytes);
    assert_eq!(protected.reclaimable_bytes, 0);
    let listing = storage
        .list_items(
            serde_json::from_value(serde_json::json!({"category":"assets","part":"skills"}))
                .expect("skill listing request"),
            Vec::new(),
        )
        .await
        .expect("installed skill listing");
    assert_eq!(listing.total, 1);
    assert_eq!(listing.items[0].name, "calendar");
    assert_eq!(listing.items[0].file_count, installed.len());
    assert_eq!(listing.total_bytes, skills.bytes);
    database.pool().close().await;
}

#[tokio::test]
async fn user_given_explicit_system_skill_filters_when_cleaning_then_every_request_is_refused_atomically(
) {
    let (root, database, storage) = fixture().await;
    let (system, installed) = seed_skills(root.path());
    let log = root.path().join("logs/TouchAI_preserved.log");
    fs::create_dir_all(log.parent().expect("log parent")).expect("log directory");
    fs::write(&log, b"preserve log").expect("log file");
    for field in [
        "parts",
        "items",
        "excludedItems",
        "itemPeriods",
        "partAgeRanges",
        "unusedScopes",
    ] {
        let mut payload = serde_json::json!({"unused":true,"categories":["assets","logs"]});
        payload[field] = match field {
            "parts" | "unusedScopes" => serde_json::json!({"assets":["system_skills"]}),
            "itemPeriods" => serde_json::json!({"system_skills":[{"start":0,"end":null}]}),
            "partAgeRanges" => serde_json::json!({"system_skills":["last_7_days"]}),
            _ => serde_json::json!({"system_skills":["system-item"]}),
        };
        let selection: StorageCleanupSelection =
            serde_json::from_value(payload).expect("system skill request");
        assert_eq!(
            selection.validate().expect_err("reject before shutdown"),
            "storage_system_skills_protected"
        );
        let result = storage
            .cleanup_selected(
                selection,
                Vec::new(),
                storage.exclusive().await.expect("lease"),
            )
            .await;
        assert_eq!(
            result.expect_err("protected skill"),
            "storage_system_skills_protected",
            "{field}"
        );
        assert!(system.iter().chain(&installed).all(|path| path.exists()));
        assert_eq!(fs::read(&log).expect("log retained"), b"preserve log");
    }
    let result = storage
        .list_items(
            serde_json::from_value(serde_json::json!({"category":"assets","part":"system_skills"}))
                .expect("protected listing request"),
            Vec::new(),
        )
        .await;
    assert_eq!(
        result.expect_err("system skills cannot be selected"),
        "storage_system_skills_protected"
    );
    database.pool().close().await;
}

#[tokio::test]
async fn user_given_system_skills_when_cleaning_resources_or_skills_then_system_files_survive() {
    for scoped in [false, true] {
        let (root, database, storage) = fixture().await;
        let (system, installed) = seed_skills(root.path());
        let original: Vec<_> = system
            .iter()
            .map(|path| fs::read(path).expect("original system skill"))
            .collect();
        let mut payload = serde_json::json!({
            "unused":true,"categories":["assets","temporary"]
        });
        if scoped {
            payload["parts"] = serde_json::json!({"assets":["skills"]});
            payload["itemPeriods"] = serde_json::json!({"skills":[{"start":0,"end":100}]});
        }
        let result = storage
            .cleanup_selected(
                serde_json::from_value(payload).expect("cleanup request"),
                Vec::new(),
                storage.exclusive().await.expect("lease"),
            )
            .await
            .expect("resource cleanup");
        for (path, contents) in system.iter().zip(original) {
            assert_eq!(fs::read(path).expect("system skill retained"), contents);
        }
        assert!(installed.iter().all(|path| !path.exists()));
        assert_eq!(result.removed_files, installed.len());
        assert_eq!(result.failed_files, 0);
        database.pool().close().await;
    }
}

#[tokio::test]
async fn user_given_a_legacy_system_skill_item_when_cleaning_then_the_request_is_refused_before_any_deletion(
) {
    let (root, database, storage) = fixture().await;
    let (system, installed) = seed_skills(root.path());
    let log = root.path().join("logs/TouchAI_preserved.log");
    fs::create_dir_all(log.parent().expect("log parent")).expect("log directory");
    fs::write(&log, b"preserve log").expect("log file");
    let legacy_id: String =
        Sha256::digest(path_key(&root.path().join("skills/.system")).as_bytes())
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect();
    let result = storage
        .cleanup_selected(
            serde_json::from_value(serde_json::json!({
                "unused":false,"categories":["assets","logs"],
                "parts":{"assets":["skills"]},"items":{"skills":[legacy_id]}
            }))
            .expect("legacy request"),
            Vec::new(),
            storage.exclusive().await.expect("lease"),
        )
        .await;
    assert_eq!(
        result.expect_err("system item cannot be removed"),
        "storage_invalid_path"
    );
    assert!(system.iter().chain(&installed).all(|path| path.exists()));
    assert_eq!(fs::read(log).expect("log retained"), b"preserve log");
    database.pool().close().await;
}
