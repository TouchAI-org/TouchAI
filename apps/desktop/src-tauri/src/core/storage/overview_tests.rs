use super::*;

fn entry(category: StorageCategory, root: &str, path: &str) -> Entry {
    let root = PathBuf::from(root);
    Entry {
        path: root.join(path),
        root,
        category,
        physical: PhysicalFile {
            identity: Some(FileIdentity {
                volume: 1,
                id: [0; 16],
            }),
            allocated: 4096,
            links: 1,
        },
        candidate: true,
        protected: false,
        modified: SystemTime::UNIX_EPOCH + Duration::from_secs(100_000),
        retired_driver: false,
    }
}

#[test]
fn user_given_mixed_case_and_unicode_paths_when_viewing_storage_then_sees_consistent_types_and_precedence(
) {
    for (category, root, path, expected) in [
        (
            StorageCategory::Attachments,
            "Originals",
            "images/a",
            StoragePart::Originals,
        ),
        (
            StorageCategory::Attachments,
            "attachments",
            "IMAGES/a",
            StoragePart::Images,
        ),
        (
            StorageCategory::Temporary,
            "temporary",
            "BROWSER-SCREENSHOT-a.png",
            StoragePart::Screenshots,
        ),
        (
            StorageCategory::Logs,
            "logs",
            "nested/CRASHES/a.txt",
            StoragePart::Crashes,
        ),
        (
            StorageCategory::Logs,
            "crashes",
            "a.txt",
            StoragePart::Activity,
        ),
        (
            StorageCategory::Recordings,
            "agent-desktop",
            "cua-driver/a",
            StoragePart::CuaRecordings,
        ),
        (
            StorageCategory::Assets,
            "skills",
            ".system/a/SKILL.md",
            StoragePart::SystemSkills,
        ),
        (
            StorageCategory::Assets,
            "SKILLS",
            ".system/a/SKILL.md",
            StoragePart::Skills,
        ),
        (
            StorageCategory::Assets,
            "resources",
            "bin/computer-use-drivers/AGENT-DESKTOP/a",
            StoragePart::AgentDesktopDriver,
        ),
        (
            StorageCategory::Assets,
            "resources",
            "BIN/computer-use-drivers/AGENT-DESKTOP/a",
            StoragePart::ToolBinaries,
        ),
        (
            StorageCategory::Browser,
            "CACHE",
            "Default/Cookies",
            StoragePart::BrowserCache,
        ),
        (
            StorageCategory::Browser,
            "browser",
            "Default/COOKIES",
            StoragePart::BrowserSiteData,
        ),
        (
            StorageCategory::Browser,
            "browser",
            "Default/History/LOCAL STORAGE/a",
            StoragePart::BrowserSiteData,
        ),
        (
            StorageCategory::Browser,
            "browser",
            "Default/HISTORY-WAL",
            StoragePart::BrowserHistory,
        ),
        (
            StorageCategory::Browser,
            "History",
            "Preferences",
            StoragePart::BrowserPreferences,
        ),
    ] {
        assert_eq!(
            entry_part(&entry(category, root, path)),
            Some(expected),
            "{root}/{path}"
        );
    }
    let mut protected = entry(StorageCategory::Clipboard, "clipboard", "123.png");
    assert_eq!(entry_part(&protected), Some(StoragePart::Unreferenced));
    protected.protected = true;
    assert_eq!(entry_part(&protected), Some(StoragePart::Referenced));
    let mut retired = entry(StorageCategory::Assets, "skills", ".system/a/SKILL.md");
    retired.retired_driver = true;
    assert_eq!(entry_part(&retired), Some(StoragePart::SystemSkills));
    retired.path = retired.root.join("user/SKILL.md");
    assert_eq!(entry_part(&retired), Some(StoragePart::RetiredDrivers));
}

#[test]
fn user_given_shared_external_and_unknown_identities_when_viewing_storage_then_sees_deduplicated_and_reclaimable_bytes(
) {
    let mut entries = vec![
        entry(StorageCategory::Attachments, "attachments", "images/first"),
        entry(StorageCategory::Clipboard, "clipboard", "1.png"),
        entry(StorageCategory::Attachments, "attachments", "files/second"),
        entry(StorageCategory::Logs, "logs", "TouchAI_shared.log"),
        entry(StorageCategory::Thumbnails, "thumbnails", "external.png"),
        entry(
            StorageCategory::Temporary,
            "temporary",
            "browser-screenshot-protected.png",
        ),
        entry(
            StorageCategory::Attachments,
            "attachments",
            "files/unknown-first",
        ),
        entry(
            StorageCategory::Attachments,
            "attachments",
            "files/unknown-second",
        ),
        entry(StorageCategory::Assets, "cua-driver", "driver.exe"),
    ];
    for (index, (identity, allocated, links)) in [
        (Some(1), 4096, 2),
        (Some(1), 4096, 2),
        (Some(2), 8192, 2),
        (Some(2), 8192, 2),
        (Some(3), 12288, 2),
        (Some(4), 4096, 1),
        (None, 512, 1),
        (None, 512, 1),
        (Some(5), 16384, 1),
    ]
    .into_iter()
    .enumerate()
    {
        entries[index].physical = PhysicalFile {
            identity: identity.map(|identity: u128| FileIdentity {
                volume: 1,
                id: identity.to_le_bytes(),
            }),
            allocated,
            links,
        };
    }
    entries[5].candidate = false;
    entries[5].protected = true;
    entries[6].modified = SystemTime::UNIX_EPOCH + Duration::from_secs(4_102_444_800);
    entries[7].modified = entries[6].modified;
    let summary = summarize(
        &entries,
        vec!["storage_scan_incomplete".into()],
        true,
        123,
        Vec::new(),
    );
    assert_eq!(summary.total_bytes, 46080);
    assert_eq!(summary.reclaimable_bytes, 4096);
    assert_eq!(summary.database_free_bytes, 123);
    assert!(summary.busy);
    assert_eq!(summary.warnings, ["storage_scan_incomplete"]);
    let attachments = summary
        .categories
        .iter()
        .find(|category| category.id == StorageCategory::Attachments)
        .unwrap();
    assert_eq!(
        (
            attachments.bytes,
            attachments.file_count,
            attachments.unused_file_count
        ),
        (13312, 4, 4)
    );
    assert_eq!(attachments.reclaimable_bytes, 4096);
    assert_eq!(
        attachments.older_than_days,
        HashMap::from([(7, 12288), (30, 12288), (90, 12288)])
    );
    let clipboard = summary
        .categories
        .iter()
        .find(|category| category.id == StorageCategory::Clipboard)
        .unwrap();
    assert_eq!(
        (
            clipboard.bytes,
            clipboard.file_count,
            clipboard.unused_file_count,
            clipboard.reclaimable_bytes
        ),
        (0, 1, 1, 0)
    );
    let resources = summary
        .categories
        .iter()
        .find(|category| category.id == StorageCategory::Assets)
        .unwrap();
    for id in [StoragePart::Drivers, StoragePart::CuaDriver] {
        let part = resources.parts.iter().find(|part| part.id == id).unwrap();
        assert_eq!(
            (part.bytes, part.file_count, part.reclaimable_bytes),
            (16384, 1, 0)
        );
        assert_eq!(
            part.older_than_days,
            HashMap::from([(7, 16384), (30, 16384), (90, 16384)])
        );
    }
}

#[tokio::test]
async fn user_given_conversations_with_queued_content_and_different_dates_when_refreshing_then_overview_agrees_with_item_sizes(
) {
    let (_root, database, storage) = fixture().await;
    sqlx::raw_sql("INSERT INTO sessions(id,session_id,title,model,last_message_at) VALUES(1,'old','旧会话','fixture','2020-01-01'),(2,'invalid','','fixture','invalid'),(3,'future','','fixture','2099-01-01'),(4,'middle','中期','fixture',datetime('now','-40 days')); INSERT INTO messages(id,session_id,role) VALUES(1,1,'user'),(2,2,'user'),(3,3,'user'); INSERT INTO message_parts(message_id,type,content,data,sort_order) VALUES(1,'text','旧内容','{}',0),(1,'text','second','{}',1),(3,'text','未来','{}',0); INSERT INTO session_pending_messages(id,session_id,position,prompt,payload_json) VALUES('pending',4,0,'queued','{}'); INSERT INTO session_turns(session_id,task_id,prompt_snapshot_json,prompt_breakdown_json,created_at) SELECT id,'turn-'||id,'{}','{}',last_message_at FROM sessions; INSERT INTO session_turn_attempts(turn_id,attempt_index,checkpoint_json,delivery_manifest_json) SELECT id,1,'{}','{}' FROM session_turns;")
        .execute(database.pool()).await.unwrap();
    let measured = storage.scan(Vec::new()).await.unwrap();
    let database_usage = measured
        .categories
        .iter()
        .find(|category| category.id == StorageCategory::Database)
        .unwrap();
    for part in [StoragePart::Sessions, StoragePart::Turns] {
        let items = storage.database_items(part).await.unwrap();
        let usage = database_usage
            .parts
            .iter()
            .find(|usage| usage.id == part)
            .unwrap();
        assert_eq!(usage.file_count, 4);
        let total: u64 = items.iter().map(|item| item.bytes).sum();
        for days in [7, 30, 90] {
            let old: u64 = items
                .iter()
                .filter(|item| {
                    item.modified_at
                        < details::modified_at(SystemTime::now()) - u64::from(days) * 86400
                })
                .map(|item| item.bytes)
                .sum();
            assert_eq!(
                usage.older_than_days[&days],
                usage.bytes.saturating_mul(old) / total
            );
        }
    }
    sqlx::query("DELETE FROM sessions")
        .execute(database.pool())
        .await
        .unwrap();
    sqlx::query("DELETE FROM session_turns")
        .execute(database.pool())
        .await
        .unwrap();
    let empty = storage.database_part_usage().await.unwrap();
    for part in empty
        .iter()
        .filter(|part| matches!(part.id, StoragePart::Sessions | StoragePart::Turns))
    {
        assert_eq!(part.file_count, 0);
        assert_eq!(
            part.older_than_days,
            HashMap::from([(7, 0), (30, 0), (90, 0)])
        );
    }
    database.pool().close().await;
}

#[tokio::test]
async fn user_given_too_many_conversations_when_refreshing_then_receives_an_explicit_limit_without_losing_data(
) {
    let (_root, database, storage) = fixture().await;
    sqlx::query("WITH RECURSIVE fixture(number) AS (VALUES(1) UNION ALL SELECT number+1 FROM fixture WHERE number<100001) INSERT INTO sessions(session_id,title,model) SELECT 'bounded-'||number,'Bounded fixture','fixture' FROM fixture")
        .execute(database.pool()).await.unwrap();
    assert_eq!(
        storage.scan(Vec::new()).await.unwrap_err(),
        "storage_scan_incomplete"
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM sessions")
            .fetch_one(database.pool())
            .await
            .unwrap(),
        100001
    );
    database.pool().close().await;
}

#[tokio::test]
async fn user_given_unordered_items_with_periods_and_exclusions_when_selecting_then_resolves_only_the_requested_records(
) {
    let (_root, database, storage) = fixture().await;
    sqlx::query("WITH RECURSIVE fixture(number) AS (VALUES(1) UNION ALL SELECT number+1 FROM fixture WHERE number<1000) INSERT INTO sessions(session_id,title,model,last_message_at) SELECT 'selection-'||number,'Fixture','fixture',CASE number%2 WHEN 0 THEN '2020-01-01' ELSE '2099-01-01' END FROM fixture")
        .execute(database.pool()).await.unwrap();
    let mut selection = StorageCleanupSelection {
        categories: vec![StorageCategory::Database],
        parts: HashMap::from([(StorageCategory::Database, vec![StoragePart::Sessions])]),
        items: HashMap::from([(
            StoragePart::Sessions,
            (1..=21)
                .filter(|number| number % 2 == 1)
                .rev()
                .map(|number| format!("session:{number}"))
                .collect(),
        )]),
        excluded_items: HashMap::from([(
            StoragePart::Sessions,
            (1..=1000)
                .filter(|number| number % 4 == 0)
                .rev()
                .map(|number| format!("session:{number}"))
                .collect(),
        )]),
        item_periods: HashMap::from([(
            StoragePart::Sessions,
            vec![StorageItemPeriod {
                start: 0,
                end: Some(1_893_456_000),
            }],
        )]),
        ..Default::default()
    };
    selection.validate().unwrap();
    let resolved = storage.selected_database_ids(&selection).await.unwrap();
    let mut actual = resolved[&StoragePart::Sessions].clone();
    actual.sort_unstable();
    assert_eq!(
        actual,
        (1..=1000)
            .filter(|number| (number % 2 == 0 || *number <= 21) && number % 4 != 0)
            .collect::<Vec<_>>()
    );
    selection
        .items
        .get_mut(&StoragePart::Sessions)
        .unwrap()
        .push("session:1001".into());
    assert_eq!(
        storage.selected_database_ids(&selection).await.unwrap_err(),
        "storage_invalid_path"
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM sessions")
            .fetch_one(database.pool())
            .await
            .unwrap(),
        1000
    );
    database.pool().close().await;
}

#[test]
fn user_given_many_disjoint_selections_when_an_exclusion_overlaps_then_receives_an_error_before_cleanup(
) {
    let mut selection = StorageCleanupSelection {
        categories: vec![StorageCategory::Database],
        parts: HashMap::from([(StorageCategory::Database, vec![StoragePart::Sessions])]),
        items: HashMap::from([(
            StoragePart::Sessions,
            (1..=5000)
                .map(|number| format!("session:{number}"))
                .collect(),
        )]),
        excluded_items: HashMap::from([(
            StoragePart::Sessions,
            (5001..=10_000)
                .map(|number| format!("session:{number}"))
                .collect(),
        )]),
        ..Default::default()
    };
    selection.validate().unwrap();
    selection
        .excluded_items
        .get_mut(&StoragePart::Sessions)
        .unwrap()
        .push("session:1".into());
    assert_eq!(selection.validate().unwrap_err(), "storage_invalid_path");
}
