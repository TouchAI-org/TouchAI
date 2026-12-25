use super::*;

fn query(value: serde_json::Value) -> StorageItemsQuery {
    serde_json::from_value(value).expect("supported listing query")
}

#[tokio::test]
async fn user_given_shared_screenshot_and_clipboard_aliases_when_viewing_storage_then_overview_and_items_agree(
) {
    let (root, database, storage) = fixture().await;
    let original = root.path().join("original.png");
    fs::write(&original, vec![9; 8192]).unwrap();
    let (attachment, cached) = attach(&database, &storage, &original).await;
    sqlx::query("UPDATE attachments SET created_at = datetime('now') WHERE id = ?")
        .bind(attachment)
        .execute(database.pool())
        .await
        .unwrap();
    let clipboard = storage.cache.join("clipboard/123.png");
    let screenshot = storage.cache.join("temporary/browser-screenshot-alias.png");
    fs::create_dir_all(clipboard.parent().unwrap()).unwrap();
    fs::create_dir_all(screenshot.parent().unwrap()).unwrap();
    fs::hard_link(&cached, &clipboard).unwrap();
    fs::hard_link(&cached, &screenshot).unwrap();
    files::make_writable(&clipboard).unwrap();
    old(&clipboard);
    files::mark_immutable(&clipboard).unwrap();
    let allocated = files::physical_file(&cached).unwrap().allocated;

    let summary = storage.scan(Vec::new()).await.unwrap();
    let category = |id| {
        summary
            .categories
            .iter()
            .find(|category| category.id == id)
            .unwrap()
    };
    assert_eq!(category(StorageCategory::Attachments).bytes, allocated);
    assert_eq!(category(StorageCategory::Clipboard).bytes, 0);
    assert_eq!(category(StorageCategory::Clipboard).file_count, 1);
    assert_eq!(category(StorageCategory::Temporary).bytes, 0);
    assert_eq!(category(StorageCategory::Temporary).file_count, 1);

    for (request, category_id) in [
        (
            serde_json::json!({"category":"temporary","part":"screenshots"}),
            StorageCategory::Temporary,
        ),
        (
            serde_json::json!({"category":"clipboard","part":"unreferenced"}),
            StorageCategory::Clipboard,
        ),
    ] {
        let usage = category(category_id);
        assert_eq!(usage.bytes, 0);
        assert_eq!(usage.logical_bytes, allocated);
        assert_eq!(usage.shared_bytes, allocated);
        let leaf = if category_id == StorageCategory::Temporary {
            StoragePart::Screenshots
        } else {
            StoragePart::Unreferenced
        };
        let part = usage.parts.iter().find(|part| part.id == leaf).unwrap();
        assert_eq!(part.logical_bytes, allocated);
        assert_eq!(part.shared_bytes, allocated);
        for warm in [true, false] {
            if !warm {
                storage.clear_items().await;
            }
            let page = storage
                .list_items(query(request.clone()), Vec::new())
                .await
                .unwrap();
            assert_eq!(page.total, 1);
            assert_eq!(page.total_bytes, allocated);
            assert_eq!(page.items[0].bytes, allocated);
            assert!(page.items[0].shared);
        }
    }
    let selection = serde_json::from_value(serde_json::json!({
        "unused": true,
        "categories": ["clipboard", "temporary"],
        "unusedScopes": { "clipboard": [], "temporary": [] }
    }))
    .unwrap();
    let cleaned = storage
        .cleanup_selected_cache(
            selection,
            Vec::new(),
            storage.exclusive_cache().await.unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(cleaned.released_bytes, 0);
    assert!(!clipboard.exists());
    assert!(!screenshot.exists());
    assert_eq!(fs::read(&cached).unwrap(), vec![9; 8192]);
    database.pool().close().await;
}

#[tokio::test]
async fn user_given_recordings_with_shared_files_when_refreshing_then_preserves_group_identifiers_counts_and_physical_sizes(
) {
    let (_root, database, storage) = fixture().await;
    let recordings = storage.cache.join("computer-use-trajectories/cua-driver");
    let first = recordings.join("recording-00000000-0000-0000-0000-000000000001");
    let second = recordings.join("recording-00000000-0000-0000-0000-000000000002");
    fs::create_dir_all(first.join("nested")).unwrap();
    fs::create_dir_all(&second).unwrap();
    let source = first.join("nested/frame.png");
    fs::write(&source, vec![7; 8192]).unwrap();
    fs::hard_link(&source, first.join("alias.png")).unwrap();
    fs::hard_link(&source, second.join("shared.png")).unwrap();
    old(&source);
    let newer = first.join("steps.json");
    fs::write(&newer, vec![8; 4096]).unwrap();
    fs::File::options()
        .write(true)
        .open(&newer)
        .unwrap()
        .set_modified(SystemTime::UNIX_EPOCH + Duration::from_secs(1000))
        .unwrap();
    let shared_bytes = files::physical_file(&source).unwrap().allocated;
    let first_bytes = shared_bytes + files::physical_file(&newer).unwrap().allocated;
    let page = storage
        .list_items(
            query(serde_json::json!({"category":"recordings","part":"cua_recordings"})),
            Vec::new(),
        )
        .await
        .unwrap();
    assert_eq!(page.total, 2);
    assert_eq!(page.total_bytes, first_bytes + shared_bytes);
    let selected = page.items.iter().find(|item| item.file_count == 3).unwrap();
    let kept = page.items.iter().find(|item| item.file_count == 1).unwrap();
    assert_eq!(selected.bytes, first_bytes);
    assert_eq!(selected.modified_at, 1000);
    assert_eq!(kept.bytes, shared_bytes);
    assert_eq!(kept.modified_at, 10);
    for (item, path) in [(selected, &first), (kept, &second)] {
        let normalized = path.to_string_lossy().replace('\\', "/");
        #[cfg(windows)]
        let normalized = normalized
            .strip_prefix("//?/")
            .unwrap_or(&normalized)
            .to_lowercase();
        use sha2::{Digest, Sha256};
        let expected: String = Sha256::digest(normalized.as_bytes())
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect();
        assert_eq!(item.id, expected);
    }
    storage.clear_items().await;
    let fresh = storage
        .list_items(
            query(serde_json::json!({"category":"recordings","part":"cua_recordings"})),
            Vec::new(),
        )
        .await
        .unwrap();
    assert_eq!(
        serde_json::to_value(&page.items).unwrap(),
        serde_json::to_value(&fresh.items).unwrap()
    );
    let selection = serde_json::from_value(serde_json::json!({
        "unused":false, "categories":["recordings"], "parts":{"recordings":["cua_recordings"]},
        "items":{"cua_recordings":[selected.id]}
    }))
    .unwrap();
    storage
        .cleanup_selected(selection, Vec::new(), storage.exclusive().await.unwrap())
        .await
        .unwrap();
    assert!(!source.exists());
    assert!(!newer.exists());
    assert!(!first.join("alias.png").exists());
    assert_eq!(fs::read(second.join("shared.png")).unwrap(), vec![7; 8192]);
    database.pool().close().await;
}

#[tokio::test]
async fn user_given_driver_subtypes_when_paging_the_parent_then_keeps_one_order_and_excludes_other_resources(
) {
    let (root, database, storage) = fixture().await;
    for index in 0..72 {
        let driver = if index % 2 == 0 {
            "cua-driver"
        } else {
            "agent-desktop"
        };
        let path = root.path().join(format!(
            "assets/bin/computer-use-drivers/{driver}/file-{index:03}"
        ));
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, vec![5; index % 9 * 4096]).unwrap();
        fs::File::options()
            .write(true)
            .open(&path)
            .unwrap()
            .set_times(fs::FileTimes::new().set_modified(
                SystemTime::UNIX_EPOCH + Duration::from_secs(1000 + (index % 11) as u64),
            ))
            .unwrap();
    }
    let font = root.path().join("assets/font/sample.woff2");
    fs::create_dir_all(font.parent().unwrap()).unwrap();
    fs::write(&font, vec![1; 65536]).unwrap();
    let mut expected = Vec::new();
    for part in ["cua_driver", "agent_desktop_driver"] {
        let child = storage
            .list_items(
                query(serde_json::json!({"category":"assets", "part":part})),
                Vec::new(),
            )
            .await
            .unwrap();
        assert_eq!(child.total, 36);
        assert_eq!(child.items.len(), 36);
        expected.extend(child.items);
    }
    let expected_bytes: u64 = expected.iter().map(|item| item.bytes).sum();
    for newest_first in [false, true] {
        expected.sort_unstable_by(|first, second| {
            (if newest_first {
                second.modified_at.cmp(&first.modified_at)
            } else {
                second.bytes.cmp(&first.bytes)
            })
            .then_with(|| first.id.cmp(&second.id))
        });
        for offset in [0, 50, 100] {
            let request = serde_json::json!({
                "category":"assets", "part":"drivers", "newestFirst":newest_first,
                "offset":offset
            });
            let page = storage
                .list_items(query(request.clone()), Vec::new())
                .await
                .unwrap();
            assert_eq!(page.total, 72);
            assert_eq!(page.total_bytes, expected_bytes);
            assert_eq!(page.unused_total, 0);
            assert_eq!(page.unused_bytes, 0);
            assert!(page.groups.is_empty());
            let expected_page: Vec<_> = expected.iter().skip(offset).take(50).collect();
            assert_eq!(
                serde_json::to_value(&page.items).unwrap(),
                serde_json::to_value(expected_page).unwrap()
            );
            let mut filtered = request;
            filtered["period"] = serde_json::json!({"start":0});
            let all_time = storage
                .list_items(query(filtered), Vec::new())
                .await
                .unwrap();
            assert_eq!(
                serde_json::to_value(page).unwrap(),
                serde_json::to_value(all_time).unwrap()
            );
        }
    }
    database.pool().close().await;
}

#[tokio::test]
async fn user_given_unused_and_zero_byte_files_when_filtering_then_totals_and_tracking_follow_the_requested_type(
) {
    let (root, database, storage) = fixture().await;
    let temporary = root.path().join("cache/temporary");
    fs::create_dir_all(&temporary).unwrap();
    let recent = SystemTime::now() + Duration::from_secs(3600);
    for (name, size, modified) in [
        (
            ".staging/attachment-old.tmp",
            8192,
            SystemTime::UNIX_EPOCH + Duration::from_secs(100),
        ),
        ("recent.tmp", 0, recent),
        (
            "browser-screenshot-old.png",
            4096,
            SystemTime::UNIX_EPOCH + Duration::from_secs(10),
        ),
    ] {
        let path = temporary.join(name);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, vec![1; size]).unwrap();
        fs::File::options()
            .write(true)
            .open(path)
            .unwrap()
            .set_times(fs::FileTimes::new().set_modified(modified))
            .unwrap();
    }
    let all = storage
        .list_items(
            query(serde_json::json!({"category":"temporary", "part":"temporary_files"})),
            Vec::new(),
        )
        .await
        .unwrap();
    let old = all
        .items
        .iter()
        .find(|item| item.name == "attachment-old.tmp")
        .unwrap();
    let recent = all
        .items
        .iter()
        .find(|item| item.name == "recent.tmp")
        .unwrap();
    assert_eq!(all.total, 2);
    assert_eq!(all.total_bytes, old.bytes);
    assert_eq!(all.unused_total, 1);
    assert_eq!(all.unused_bytes, old.bytes);
    let sibling = storage
        .list_items(
            query(serde_json::json!({"category":"temporary", "part":"screenshots"})),
            Vec::new(),
        )
        .await
        .unwrap();
    assert_eq!(sibling.total, 1);
    let searched = storage.list_items(
        query(serde_json::json!({"category":"temporary", "part":"temporary_files", "search":"recent"})),
        Vec::new(),
    ).await.unwrap();
    assert_eq!(searched.total, 1);
    assert_eq!(searched.total_bytes, 0);
    assert_eq!(searched.unused_total, 0);
    let filtered = storage
        .list_items(
            query(serde_json::json!({
                "category":"temporary", "part":"temporary_files", "periodBoundaries":[500],
                "period":{"start":0,"end":500}, "trackedIds":[recent.id, sibling.items[0].id]
            })),
            Vec::new(),
        )
        .await
        .unwrap();
    assert_eq!(filtered.total, 1);
    assert_eq!(filtered.total_bytes, old.bytes);
    assert_eq!(filtered.unused_total, 1);
    assert_eq!(filtered.unused_bytes, old.bytes);
    assert_eq!(filtered.items[0].id, old.id);
    assert_eq!(filtered.tracked_items.len(), 1);
    assert_eq!(filtered.tracked_items[0].id, recent.id);
    assert_eq!(filtered.groups.len(), 2);
    assert_eq!(
        filtered
            .groups
            .iter()
            .map(|group| group.total)
            .sum::<usize>(),
        2
    );
    assert_eq!(
        filtered.groups.iter().map(|group| group.bytes).sum::<u64>(),
        all.total_bytes
    );
    database.pool().close().await;
}

#[tokio::test]
async fn user_given_one_hundred_thousand_items_when_opening_the_last_page_then_both_orders_retain_every_item(
) {
    let (_root, database, storage) = fixture().await;
    let items = (0..MAX_ENTRIES)
        .map(|index| StorageItem {
            id: format!("{index:06}"),
            name: format!("Report-{index}"),
            bytes: index as u64,
            modified_at: (MAX_ENTRIES - index) as u64,
            file_count: 1,
            unused: false,
            shared: false,
        })
        .collect();
    let snapshot = super::super::item_cache::ItemSnapshot::new(
        StorageCategory::Database,
        StoragePart::Sessions,
        items,
    )
    .unwrap();
    let snapshot_id = snapshot.id.clone();
    storage
        .item_cache
        .lock()
        .await
        .insert(snapshot, std::time::Instant::now());
    for (newest_first, first_id, last_id) in
        [(false, "000049", "000000"), (true, "099950", "099999")]
    {
        let page = storage
            .list_items(
                query(serde_json::json!({
                    "category":"database", "part":"sessions", "snapshot":snapshot_id,
                    "offset":99_950, "newestFirst":newest_first, "trackedIds":["099999"]
                })),
                Vec::new(),
            )
            .await
            .unwrap();
        assert_eq!(page.total, 100_000);
        assert_eq!(page.total_bytes, 4_999_950_000);
        assert_eq!(page.items.len(), 50);
        assert_eq!(page.items.first().unwrap().id, first_id);
        assert_eq!(page.items.last().unwrap().id, last_id);
        assert_eq!(page.tracked_items.len(), 1);
        assert_eq!(page.tracked_items[0].name, "Report-99999");
    }
    database.pool().close().await;
}

#[tokio::test]
async fn user_given_multilingual_names_when_searching_across_pages_then_keeps_original_names_and_filtered_totals(
) {
    let (root, database, storage) = fixture().await;
    let logs = root.path().join("logs");
    fs::create_dir_all(logs.join("crashes")).unwrap();
    let names = [
        "Report-FINAL.log",
        "附件-报告.LOG",
        "Résumé.LOG",
        "LOG-ΟΣ",
        "İstanbul.LOG",
        "ǅungla.LOG",
    ];
    for name in names {
        fs::write(logs.join(name), b"content").unwrap();
        fs::write(logs.join("crashes").join(name), b"sibling").unwrap();
    }
    for index in 0..65 {
        fs::write(logs.join(format!("ARCHIVE-{index:03}.LOG")), b"archive").unwrap();
    }
    let all = storage
        .list_items(
            query(serde_json::json!({"category":"logs","part":"activity"})),
            Vec::new(),
        )
        .await
        .unwrap();
    assert_eq!(all.total, 71);
    for (search, expected) in [
        ("report-final", "Report-FINAL.log"),
        ("附件-报告.log", "附件-报告.LOG"),
        ("RÉSUMÉ", "Résumé.LOG"),
        ("ος", "LOG-ΟΣ"),
        ("i\u{307}stanbul", "İstanbul.LOG"),
        ("ǆUNGLA", "ǅungla.LOG"),
    ] {
        let page = storage
            .list_items(
                query(serde_json::json!({
                    "category":"logs", "part":"activity", "snapshot":all.snapshot,
                    "search":search, "periodBoundaries":[1]
                })),
                Vec::new(),
            )
            .await
            .unwrap();
        assert_eq!(page.total, 1, "{search}");
        assert_eq!(page.items[0].name, expected);
        assert_eq!(page.total_bytes, page.items[0].bytes);
        assert_eq!(page.groups.len(), 1);
        assert_eq!(page.groups[0].total, 1);
        assert_eq!(page.groups[0].bytes, page.total_bytes);
        let excluded = storage
            .list_items(
                query(serde_json::json!({
                    "category":"logs", "part":"activity", "snapshot":all.snapshot,
                    "search":search, "period":{"start":0,"end":1},
                    "trackedIds":[page.items[0].id]
                })),
                Vec::new(),
            )
            .await
            .unwrap();
        assert_eq!(excluded.total, 0);
        assert!(excluded.items.is_empty());
        assert_eq!(excluded.tracked_items.len(), 1);
        assert_eq!(excluded.tracked_items[0].name, expected);
    }
    let first = storage
        .list_items(
            query(serde_json::json!({
                "category":"logs", "part":"activity", "snapshot":all.snapshot,
                "search":"aRcHiVe-", "newestFirst":true
            })),
            Vec::new(),
        )
        .await
        .unwrap();
    let last = storage
        .list_items(
            query(serde_json::json!({
                "category":"logs", "part":"activity", "snapshot":all.snapshot,
                "search":"ARCHIVE-", "newestFirst":true, "offset":50
            })),
            Vec::new(),
        )
        .await
        .unwrap();
    assert_eq!(first.total, 65);
    assert_eq!(last.total, first.total);
    assert_eq!(last.total_bytes, first.total_bytes);
    assert_eq!(first.items.len(), 50);
    assert_eq!(last.items.len(), 15);
    assert!(last
        .items
        .iter()
        .all(|item| !first.items.iter().any(|previous| previous.id == item.id)));
    database.pool().close().await;
}

#[tokio::test]
async fn user_given_an_inflight_overview_when_closing_the_picker_then_its_completed_scan_does_not_restore_cached_files(
) {
    let (root, database, storage) = fixture().await;
    let logs = root.path().join("logs");
    fs::create_dir_all(&logs).unwrap();
    fs::write(logs.join("first.log"), b"first").unwrap();
    let maintenance = database.maintenance().await.unwrap();
    let mut overview = Box::pin(storage.scan(Vec::new()));
    assert!(futures::poll!(&mut overview).is_pending());
    storage.clear_items().await;
    drop(maintenance);
    overview.await.unwrap();
    fs::write(logs.join("later.log"), b"later").unwrap();
    let page = storage
        .list_items(
            query(serde_json::json!({"category":"logs","part":"activity"})),
            Vec::new(),
        )
        .await
        .unwrap();
    assert_eq!(
        page.total, 2,
        "closing discards even a scan waiting for database access"
    );
    database.pool().close().await;
}

#[tokio::test]
async fn user_given_a_full_listing_queue_when_cancelling_a_request_then_can_retry_without_retaining_unbounded_work(
) {
    let (_root, database, storage) = fixture().await;
    let maintenance = database.maintenance().await.unwrap();
    let mut pending = Vec::new();
    for _index in 0..32 {
        let mut request = Box::pin(storage.list_items(
            query(serde_json::json!({"category":"database","part":"sessions"})),
            Vec::new(),
        ));
        assert!(futures::poll!(&mut request).is_pending());
        pending.push(request);
    }
    let overflow = storage
        .list_items(
            query(serde_json::json!({"category":"database","part":"sessions"})),
            Vec::new(),
        )
        .await;
    assert_eq!(overflow.unwrap_err(), "storage_busy");
    pending.pop();
    let mut retry = Box::pin(storage.list_items(
        query(serde_json::json!({"category":"database","part":"sessions"})),
        Vec::new(),
    ));
    assert!(futures::poll!(&mut retry).is_pending());
    drop(pending);
    drop(maintenance);
    assert_eq!(retry.await.unwrap().total, 0);
    database.pool().close().await;
}

#[test]
fn user_given_nested_directories_when_listing_with_entry_and_depth_limits_then_receives_all_paths_or_an_explicit_error(
) {
    let parent = fs::canonicalize(std::env::temp_dir()).unwrap();
    let root = tempfile::tempdir_in(parent).unwrap();
    let nested = root.path().join("nested");
    fs::create_dir(&nested).unwrap();
    fs::write(nested.join("file"), b"content").unwrap();
    fs::create_dir(root.path().join("empty")).unwrap();
    let mut paths = files::walk_entries(root.path(), 4, true).unwrap();
    paths.sort();
    let mut expected = vec![
        root.path().to_path_buf(),
        nested.clone(),
        nested.join("file"),
        root.path().join("empty"),
    ];
    expected.sort();
    assert_eq!(paths, expected);
    assert_eq!(
        files::walk(root.path(), 3).unwrap_err(),
        "storage_scan_incomplete"
    );
    assert_eq!(
        files::walk(root.path(), 4).unwrap(),
        vec![nested.join("file")]
    );
    let mut deep = nested;
    for _depth in 1..65 {
        deep = deep.join("x");
        fs::create_dir(&deep).unwrap();
    }
    assert_eq!(
        files::walk(root.path(), 1000).unwrap_err(),
        "storage_scan_incomplete"
    );
}

#[tokio::test]
async fn user_given_an_overview_when_opening_file_parts_then_browses_that_scan_until_refresh() {
    let (root, database, storage) = fixture().await;
    let logs = root.path().join("logs");
    fs::create_dir_all(logs.join("crashes")).unwrap();
    fs::write(logs.join("activity.log"), b"activity").unwrap();
    fs::write(logs.join("crashes/first.txt"), b"crash").unwrap();
    let summary = storage.scan(Vec::new()).await.unwrap();
    let measured = summary
        .categories
        .iter()
        .find(|entry| entry.id == StorageCategory::Logs)
        .unwrap();
    fs::write(logs.join("later.log"), b"later activity").unwrap();
    fs::write(logs.join("crashes/later.txt"), b"later crash").unwrap();
    let mut total_bytes = 0;
    for part in ["activity", "crashes"] {
        let page = storage
            .list_items(
                query(serde_json::json!({"category":"logs","part":part})),
                Vec::new(),
            )
            .await
            .unwrap();
        assert_eq!(
            page.total, 1,
            "opening a part retains the overview's measured files"
        );
        total_bytes += page.total_bytes;
    }
    assert_eq!(total_bytes, measured.bytes);
    storage.clear_items().await;
    let refreshed = storage
        .list_items(
            query(serde_json::json!({"category":"logs","part":"activity"})),
            Vec::new(),
        )
        .await
        .unwrap();
    assert_eq!(refreshed.total, 2);
    database.pool().close().await;
}

#[tokio::test]
async fn user_given_one_file_part_when_opening_a_sibling_then_keeps_consistent_files_and_tracking()
{
    let (root, database, storage) = fixture().await;
    let logs = root.path().join("logs");
    fs::create_dir_all(logs.join("crashes")).unwrap();
    fs::write(logs.join("activity.log"), b"activity").unwrap();
    fs::write(logs.join("crashes/first.txt"), b"crash").unwrap();
    let activity = storage
        .list_items(
            query(serde_json::json!({"category":"logs","part":"activity"})),
            Vec::new(),
        )
        .await
        .unwrap();
    fs::write(logs.join("crashes/later.txt"), b"later").unwrap();
    let crashes = storage.list_items(query(serde_json::json!({"category":"logs","part":"crashes","trackedIds":[activity.items[0].id]})), Vec::new()).await.unwrap();
    assert_eq!(crashes.total, 1);
    assert_eq!(crashes.items[0].name, "first.txt");
    assert!(
        crashes.tracked_items.is_empty(),
        "tracking never leaks another part"
    );
    storage.clear_items().await;
    let refreshed = storage
        .list_items(
            query(serde_json::json!({"category":"logs","part":"crashes"})),
            Vec::new(),
        )
        .await
        .unwrap();
    assert_eq!(refreshed.total, 2);
    database.pool().close().await;
}

#[tokio::test]
async fn user_given_a_blocked_cold_listing_when_searching_cached_files_then_does_not_wait_for_database_access(
) {
    let (root, database, storage) = fixture().await;
    fs::create_dir_all(root.path().join("logs")).unwrap();
    fs::write(root.path().join("logs/selected.log"), b"selected").unwrap();
    let first = storage
        .list_items(
            query(serde_json::json!({"category":"logs","part":"activity"})),
            Vec::new(),
        )
        .await
        .unwrap();
    let maintenance = database.maintenance().await.unwrap();
    let mut cold = Box::pin(storage.list_items(
        query(serde_json::json!({"category":"database","part":"sessions"})),
        Vec::new(),
    ));
    assert!(futures::poll!(&mut cold).is_pending());
    let result = tokio::time::timeout(Duration::from_secs(5), storage.list_items(query(serde_json::json!({"category":"logs","part":"activity","snapshot":first.snapshot,"search":"selected"})), Vec::new())).await;
    drop(maintenance);
    drop(cold);
    let page = result
        .expect("cached search does not depend on the blocked database")
        .unwrap();
    assert_eq!(page.total, 1);
    assert_eq!(page.items[0].name, "selected.log");
    database.pool().close().await;
}

#[tokio::test]
async fn user_given_an_inflight_listing_when_clearing_items_then_old_work_cannot_restore_the_cache()
{
    let (_root, database, storage) = fixture().await;
    let maintenance = database.maintenance().await.unwrap();
    let mut listing = Box::pin(storage.list_items(
        query(serde_json::json!({"category":"database","part":"sessions"})),
        Vec::new(),
    ));
    assert!(futures::poll!(&mut listing).is_pending());
    let cleared = tokio::time::timeout(Duration::from_secs(5), storage.clear_items()).await;
    drop(maintenance);
    assert!(
        cleared.is_ok(),
        "closing the picker must not wait for an unrelated database lease"
    );
    assert_eq!(listing.await.unwrap_err(), "storage_snapshot_expired");
    let fresh = storage
        .list_items(
            query(serde_json::json!({"category":"database","part":"sessions"})),
            Vec::new(),
        )
        .await
        .unwrap();
    assert_eq!(fresh.total, 0);
    database.pool().close().await;
}

#[tokio::test]
async fn user_given_a_listing_when_files_change_between_pages_then_browses_one_stable_snapshot() {
    let (root, database, storage) = fixture().await;
    let logs = root.path().join("logs");
    fs::create_dir_all(&logs).unwrap();
    for index in 0..60 {
        fs::write(logs.join(format!("sample-{index}.log")), b"sample").unwrap();
    }
    let first = storage
        .list_items(
            query(serde_json::json!({"category":"logs","part":"activity"})),
            Vec::new(),
        )
        .await
        .unwrap();
    let snapshot = serde_json::to_value(&first).unwrap()["snapshot"]
        .as_str()
        .expect("listing snapshot")
        .to_string();
    fs::write(logs.join("new.log"), b"new sample").unwrap();
    let next = storage.list_items(query(serde_json::json!({"category":"logs","part":"activity","snapshot":snapshot,"offset":50})), Vec::new()).await.unwrap();
    assert_eq!(next.total, 60);
    assert_eq!(next.items.len(), 10);
    assert!(next
        .items
        .iter()
        .all(|item| !first.items.iter().any(|previous| previous.id == item.id)));
    let searched = storage.list_items(query(serde_json::json!({"category":"logs","part":"activity","snapshot":snapshot,"search":"new.log"})), Vec::new()).await.unwrap();
    assert_eq!(searched.total, 0);
    storage.scan(Vec::new()).await.unwrap();
    assert_eq!(storage.list_items(query(serde_json::json!({"category":"logs","part":"activity","snapshot":snapshot,"offset":50})), Vec::new()).await.unwrap_err(), "storage_snapshot_expired");
    let fresh = storage
        .list_items(
            query(serde_json::json!({"category":"logs","part":"activity"})),
            Vec::new(),
        )
        .await
        .unwrap();
    assert_eq!(fresh.total, 61);
    database.pool().close().await;
}

#[tokio::test]
async fn user_given_a_snapshot_when_cleaning_then_revalidates_files_and_invalidates_the_listing() {
    let (root, database, storage) = fixture().await;
    let logs = root.path().join("logs");
    fs::create_dir_all(&logs).unwrap();
    fs::write(logs.join("sample.log"), b"sample").unwrap();
    let first = storage
        .list_items(
            query(serde_json::json!({"category":"logs","part":"activity"})),
            Vec::new(),
        )
        .await
        .unwrap();
    let snapshot = serde_json::to_value(&first).unwrap()["snapshot"]
        .as_str()
        .expect("listing snapshot")
        .to_string();
    fs::remove_file(logs.join("sample.log")).unwrap();
    let selection = serde_json::from_value(serde_json::json!({"unused":false,"categories":["logs"],"parts":{"logs":["activity"]},"items":{"activity":[first.items[0].id]}})).unwrap();
    assert_eq!(
        storage
            .cleanup_selected(selection, Vec::new(), storage.exclusive().await.unwrap())
            .await
            .err()
            .unwrap(),
        "storage_invalid_path"
    );
    assert_eq!(
        storage
            .list_items(
                query(serde_json::json!({"category":"logs","part":"activity","snapshot":snapshot})),
                Vec::new()
            )
            .await
            .unwrap_err(),
        "storage_snapshot_expired"
    );
    database.pool().close().await;
}

#[tokio::test]
async fn user_given_tracked_selections_when_renewing_after_files_change_then_receives_only_current_survivors_outside_the_visible_results(
) {
    let (root, database, storage) = fixture().await;
    let logs = root.path().join("logs");
    fs::create_dir_all(&logs).unwrap();
    for name in ["excluded.log", "selected.log", "deleted.log"] {
        let path = logs.join(name);
        fs::write(&path, b"original").unwrap();
        old(&path);
    }
    let first = storage
        .list_items(
            query(serde_json::json!({"category":"logs","part":"activity"})),
            Vec::new(),
        )
        .await
        .unwrap();
    let id = |name: &str| {
        first
            .items
            .iter()
            .find(|item| item.name == name)
            .unwrap()
            .id
            .clone()
    };
    let tracked_ids = vec![
        id("excluded.log"),
        id("selected.log"),
        id("deleted.log"),
        id("excluded.log"),
        "unknown".into(),
    ];
    fs::remove_file(logs.join("deleted.log")).unwrap();
    let mut expected = Vec::new();
    for (name, size, timestamp) in [("excluded.log", 32_768, 50), ("selected.log", 65_536, 70)] {
        let path = logs.join(name);
        fs::write(&path, vec![7_u8; size]).unwrap();
        fs::File::options()
            .write(true)
            .open(&path)
            .unwrap()
            .set_times(
                fs::FileTimes::new()
                    .set_modified(SystemTime::UNIX_EPOCH + Duration::from_secs(timestamp)),
            )
            .unwrap();
        expected.push(serde_json::json!({
            "id": id(name),
            "name": name,
            "bytes": files::physical_file(&path).unwrap().allocated,
            "modifiedAt": timestamp,
            "fileCount": 1,
            "unused": false
        }));
    }
    fs::write(logs.join("untracked.log"), b"new untracked file").unwrap();

    let cached = storage
        .list_items(
            query(serde_json::json!({
                "category":"logs", "part":"activity", "snapshot":first.snapshot,
                "search":"untracked", "trackedIds":tracked_ids
            })),
            Vec::new(),
        )
        .await
        .unwrap();
    let cached = serde_json::to_value(cached).unwrap();
    assert_eq!(cached["items"], serde_json::json!([]));
    assert_eq!(cached["total"], 0);
    let cached_tracked = cached["trackedItems"].as_array().unwrap();
    assert_eq!(cached_tracked.len(), first.items.len());
    for item in &first.items {
        assert!(cached_tracked.contains(&serde_json::to_value(item).unwrap()));
    }

    storage.clear_items().await;
    let mut snapshot = None::<String>;
    for (filter, total) in [
        (serde_json::json!({"search":"untracked"}), 1),
        (serde_json::json!({"period":{"start":100,"end":200}}), 0),
        (serde_json::json!({"offset":50,"newestFirst":true}), 3),
        (serde_json::json!({"ageRanges":["last_7_days"]}), 1),
    ] {
        let mut request = serde_json::json!({
            "category":"logs", "part":"activity", "snapshot":snapshot,
            "trackedIds":tracked_ids
        });
        request
            .as_object_mut()
            .unwrap()
            .extend(filter.as_object().unwrap().clone());
        let page = storage
            .list_items(query(request), Vec::new())
            .await
            .unwrap();
        assert_ne!(page.snapshot, first.snapshot);
        if let Some(previous) = &snapshot {
            assert_eq!(&page.snapshot, previous);
        }
        snapshot = Some(page.snapshot.clone());
        assert_eq!(page.total, total);
        assert!(page.items.iter().all(|item| item.name == "untracked.log"));
        let value = serde_json::to_value(page).unwrap();
        let mut tracked = value["trackedItems"].as_array().unwrap().clone();
        tracked.sort_by(|left, right| left["name"].as_str().cmp(&right["name"].as_str()));
        assert_eq!(tracked, expected);
    }
    database.pool().close().await;
}

#[tokio::test]
async fn user_given_no_surviving_tracked_selection_when_listing_then_receives_no_unrequested_metadata(
) {
    let (root, database, storage) = fixture().await;
    let logs = root.path().join("logs");
    fs::create_dir_all(&logs).unwrap();
    fs::write(logs.join("untracked.log"), b"untracked").unwrap();
    for tracking in [
        serde_json::json!({}),
        serde_json::json!({"trackedIds":[]}),
        serde_json::json!({"trackedIds":["missing"]}),
    ] {
        let mut request = serde_json::json!({"category":"logs","part":"activity"});
        request
            .as_object_mut()
            .unwrap()
            .extend(tracking.as_object().unwrap().clone());
        let page = storage
            .list_items(query(request), Vec::new())
            .await
            .unwrap();
        assert_eq!(page.total, 1);
        assert_eq!(page.items[0].name, "untracked.log");
        let value = serde_json::to_value(page).unwrap();
        assert_eq!(value["trackedItems"], serde_json::json!([]));
    }
    database.pool().close().await;
}

#[tokio::test]
async fn user_given_oversized_tracking_when_listing_then_is_rejected_and_can_retry_at_the_limits() {
    let (root, database, storage) = fixture().await;
    let logs = root.path().join("logs");
    fs::create_dir_all(&logs).unwrap();
    fs::write(logs.join("selected.log"), b"selected").unwrap();
    let first = storage
        .list_items(
            query(serde_json::json!({"category":"logs","part":"activity"})),
            Vec::new(),
        )
        .await
        .unwrap();
    for tracked_ids in [
        vec!["x".repeat(81)],
        vec!["é".repeat(41)],
        vec!["x".to_string(); MAX_ENTRIES + 1],
    ] {
        assert_eq!(
            storage
                .list_items(
                    query(serde_json::json!({
                        "category":"logs", "part":"activity", "snapshot":first.snapshot,
                        "trackedIds":tracked_ids
                    })),
                    Vec::new(),
                )
                .await
                .unwrap_err(),
            "storage_invalid_path"
        );
    }
    let mut tracked_ids = vec!["x".to_string(); MAX_ENTRIES];
    tracked_ids[0] = "x".repeat(80);
    tracked_ids[1] = "é".repeat(40);
    tracked_ids[2] = first.items[0].id.clone();
    tracked_ids[3] = first.items[0].id.clone();
    let page = storage
        .list_items(
            query(serde_json::json!({
                "category":"logs", "part":"activity", "snapshot":first.snapshot,
                "trackedIds":tracked_ids
            })),
            Vec::new(),
        )
        .await
        .unwrap();
    let value = serde_json::to_value(page).unwrap();
    assert_eq!(
        value["trackedItems"],
        serde_json::to_value(&first.items).unwrap()
    );
    assert_eq!(value["items"], serde_json::to_value(&first.items).unwrap());
    assert_eq!(value["total"], first.total);
    assert_eq!(value["totalBytes"], first.total_bytes);
    database.pool().close().await;
}
