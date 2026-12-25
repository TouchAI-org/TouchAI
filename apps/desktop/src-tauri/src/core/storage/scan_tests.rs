use super::*;

#[tokio::test]
async fn user_given_shared_files_when_opening_storage_then_receives_partial_usage_before_the_final_exact_summary(
) {
    let (root, database, storage) = fixture().await;
    let logs = root.path().join("logs");
    fs::create_dir_all(&logs).unwrap();
    let first = logs.join("TouchAI_first.log");
    fs::write(&first, vec![7_u8; 8192]).unwrap();
    fs::hard_link(&first, logs.join("TouchAI_second.log")).unwrap();
    fs::write(logs.join("TouchAI_third.log"), vec![8_u8; 16384]).unwrap();
    let updates = Arc::new(std::sync::Mutex::new(Vec::new()));
    let observed = updates.clone();
    let measured = storage
        .scan_with_progress(
            Vec::new(),
            Some(Box::new(move |progress| {
                observed.lock().unwrap().push(progress);
                true
            })),
        )
        .await
        .unwrap();
    // The guard lives in its own block. `await_holding_lock` reads the binding's scope,
    // so an explicit `drop` before the await below does not satisfy it, and the guard is
    // not held across the await either way.
    {
        let updates = updates.lock().unwrap();
        assert!(updates.len() >= 2);
        assert!(updates.first().unwrap().total_bytes < measured.total_bytes);
        let last = updates.last().unwrap();
        assert_eq!(last.total_bytes, measured.total_bytes);
        for category in &last.categories {
            let final_category = measured
                .categories
                .iter()
                .find(|usage| usage.id == category.id)
                .unwrap();
            assert_eq!(category.bytes, final_category.bytes);
            assert_eq!(category.logical_bytes, final_category.logical_bytes);
            assert_eq!(category.shared_bytes, final_category.shared_bytes);
            assert_eq!(category.file_count, final_category.file_count);
        }
        let payload = serde_json::to_value(last).unwrap();
        assert_eq!(payload.as_object().unwrap().len(), 2);
        assert!(payload["categories"][0].get("fileCount").is_some());
    }
    database.pool().close().await;
}

#[tokio::test]
async fn user_given_a_closed_progress_receiver_when_scanning_then_still_receives_the_complete_summary(
) {
    let (root, database, storage) = fixture().await;
    fs::create_dir_all(root.path().join("logs")).unwrap();
    fs::write(root.path().join("logs/TouchAI_first.log"), vec![7_u8; 8192]).unwrap();
    let updates = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let observed = updates.clone();
    let measured = storage
        .scan_with_progress(
            Vec::new(),
            Some(Box::new(move |_| {
                observed.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                false
            })),
        )
        .await
        .unwrap();
    assert_eq!(updates.load(std::sync::atomic::Ordering::Relaxed), 1);
    assert!(measured.total_bytes > 0);
    assert!(measured.warnings.is_empty());
    database.pool().close().await;
}

#[cfg(any(unix, windows))]
#[test]
fn user_given_a_failed_root_when_progress_finishes_then_keeps_only_valid_roots_and_deduplicates_shared_files(
) {
    let root = tempfile::tempdir().unwrap();
    let valid = root.path().join("valid");
    let invalid = root.path().join("invalid");
    let outside = root.path().join("outside");
    for directory in [&valid, &invalid, &outside] {
        fs::create_dir(directory).unwrap();
    }
    let file = valid.join("TouchAI_keep.log");
    fs::write(&file, vec![7_u8; 8192]).unwrap();
    fs::write(invalid.join("TouchAI_discard.log"), vec![8_u8; 16384]).unwrap();
    directory_link(&outside, &invalid.join("redirect"));
    let updates = Arc::new(std::sync::Mutex::new(Vec::new()));
    let observed = updates.clone();
    let (entries, warnings) = scan_entries_with_progress(
        vec![
            (valid, StorageCategory::Logs),
            (invalid, StorageCategory::Logs),
        ],
        &HashSet::new(),
        Some(Box::new(move |progress| {
            observed.lock().unwrap().push(progress);
            true
        })),
    );
    assert_eq!(entries.len(), 1);
    assert!(warnings.contains(&"storage_scan_incomplete".to_string()));
    let updates = updates.lock().unwrap();
    let last = updates.last().unwrap();
    assert_eq!(
        last.total_bytes,
        files::physical_file(&file).unwrap().allocated
    );
    assert_eq!(
        last.categories
            .iter()
            .map(|category| category.file_count)
            .sum::<usize>(),
        1
    );
}

#[cfg(windows)]
#[test]
fn user_given_a_directory_being_scanned_when_a_writer_replaces_it_then_replacement_waits_until_scanning_finishes(
) {
    let root = tempfile::tempdir().unwrap();
    let directory = root.path().join("managed");
    let moved = root.path().join("replaced");
    fs::create_dir(&directory).unwrap();
    fs::write(directory.join("first.log"), b"first").unwrap();
    fs::write(directory.join("second.log"), b"second").unwrap();
    let scanned = files::scan_files(&directory, 3, |path, result| {
        assert!(fs::rename(&directory, &moved).is_err());
        assert!(result.is_ok());
        path
    })
    .unwrap();
    assert_eq!(scanned.len(), 2);
    fs::rename(&directory, &moved).unwrap();
    assert_eq!(fs::read(moved.join("first.log")).unwrap(), b"first");
    assert_eq!(fs::read(moved.join("second.log")).unwrap(), b"second");
}

#[test]
fn user_given_bounded_directory_scanning_when_a_tree_is_missing_or_too_large_then_receives_empty_results_or_an_explicit_error(
) {
    let root = tempfile::tempdir().unwrap();
    assert!(
        files::scan_files(&root.path().join("missing"), 1, |_, _| ())
            .unwrap()
            .is_empty()
    );
    let nested = root.path().join("nested");
    fs::create_dir(&nested).unwrap();
    fs::write(nested.join("first.log"), b"content").unwrap();
    let paths = files::scan_files(root.path(), 3, |path, result| {
        assert!(result.is_ok());
        path
    })
    .unwrap();
    assert_eq!(paths, vec![nested.join("first.log")]);
    assert_eq!(
        files::scan_files(root.path(), 2, |_, _| ()).unwrap_err(),
        "storage_scan_incomplete"
    );
    let mut deep = nested;
    for _depth in 1..65 {
        deep = deep.join("x");
        fs::create_dir(&deep).unwrap();
    }
    assert_eq!(
        files::scan_files(root.path(), 1000, |_, _| ()).unwrap_err(),
        "storage_scan_incomplete"
    );
}

#[tokio::test]
async fn user_given_nested_files_and_shared_bytes_when_refreshing_then_sees_current_counts_dates_and_physical_totals(
) {
    let (root, database, storage) = fixture().await;
    let logs = root.path().join("logs");
    fs::create_dir_all(logs.join("nested/deeper")).unwrap();
    let first = logs.join("nested/deeper/TouchAI_first.log");
    let second = logs.join("TouchAI_second.log");
    fs::write(&first, vec![7_u8; 8192]).unwrap();
    let modified = SystemTime::now() - Duration::from_secs(40 * 86400);
    fs::File::options()
        .write(true)
        .open(&first)
        .unwrap()
        .set_modified(modified)
        .unwrap();
    fs::hard_link(&first, &second).unwrap();
    let allocated = files::physical_file(&first).unwrap().allocated;
    let measured = storage.scan(Vec::new()).await.unwrap();
    assert!(measured.warnings.is_empty());
    let usage = measured
        .categories
        .iter()
        .find(|usage| usage.id == StorageCategory::Logs)
        .unwrap();
    assert_eq!(usage.file_count, 2);
    assert_eq!(usage.bytes, allocated);
    assert_eq!(usage.older_than_days[&30], allocated);
    assert_eq!(usage.older_than_days[&90], 0);
    let page = storage
        .list_items(
            serde_json::from_value(serde_json::json!({"category":"logs","part":"activity"}))
                .unwrap(),
            Vec::new(),
        )
        .await
        .unwrap();
    assert_eq!(page.total, 2);
    assert!(page
        .items
        .iter()
        .all(|item| item.modified_at == details::modified_at(modified)));
    fs::remove_file(&second).unwrap();
    let fresh = logs.join("nested/fresh.log");
    fs::write(&fresh, vec![8_u8; 16384]).unwrap();
    let measured = storage.scan(Vec::new()).await.unwrap();
    let usage = measured
        .categories
        .iter()
        .find(|usage| usage.id == StorageCategory::Logs)
        .unwrap();
    assert!(measured.warnings.is_empty());
    assert_eq!(usage.file_count, 2);
    assert_eq!(
        usage.bytes,
        allocated + files::physical_file(&fresh).unwrap().allocated
    );
    assert_eq!(usage.older_than_days[&30], allocated);
    database.pool().close().await;
}

#[cfg(any(unix, windows))]
#[tokio::test]
async fn user_given_an_internal_directory_redirect_when_scanning_then_sees_no_partial_files_from_that_tree(
) {
    let (root, database, storage) = fixture().await;
    let logs = root.path().join("logs");
    let outside = root.path().join("outside");
    fs::create_dir_all(logs.join("nested")).unwrap();
    fs::create_dir_all(&outside).unwrap();
    fs::write(logs.join("TouchAI_owned.log"), b"owned").unwrap();
    let retained = outside.join("keep.log");
    fs::write(&retained, b"external content").unwrap();
    directory_link(&outside, &logs.join("nested/redirect"));
    let measured = storage.scan(Vec::new()).await.unwrap();
    assert!(measured
        .warnings
        .iter()
        .any(|warning| warning == "storage_invalid_path"));
    assert!(measured
        .warnings
        .iter()
        .any(|warning| warning == "storage_scan_incomplete"));
    let usage = measured
        .categories
        .iter()
        .find(|usage| usage.id == StorageCategory::Logs)
        .unwrap();
    assert_eq!(usage.file_count, 0);
    assert_eq!(usage.bytes, 0);
    assert_eq!(
        storage
            .cleanup(vec![StorageCategory::Logs], Vec::new())
            .await
            .unwrap_err(),
        "storage_scan_incomplete"
    );
    assert_eq!(fs::read(retained).unwrap(), b"external content");
    assert_eq!(fs::read(logs.join("TouchAI_owned.log")).unwrap(), b"owned");
    database.pool().close().await;
}
