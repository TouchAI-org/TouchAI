use super::*;

#[tokio::test]
async fn user_given_equivalent_pinned_paths_when_cleaning_then_keeps_the_retained_clipboard_file() {
    let (_root, database, storage) = fixture().await;
    let clipboard = storage.cache.join("clipboard/123.png");
    fs::create_dir_all(clipboard.parent().unwrap()).unwrap();
    fs::write(&clipboard, b"retained draft image").unwrap();
    old(&clipboard);
    let hold = storage.hold("main").await.unwrap();
    let spelling = PathBuf::from(format!("{}/./clipboard//123.png", storage.cache.display()));
    let pin = storage.pin_paths("main", vec![spelling]).await.unwrap();
    storage.release("main", &hold).await.unwrap();

    storage
        .cleanup(vec![StorageCategory::Clipboard], Vec::new())
        .await
        .unwrap();
    assert_eq!(fs::read(&clipboard).unwrap(), b"retained draft image");
    storage.release("main", &pin).await.unwrap();
    storage
        .cleanup(vec![StorageCategory::Clipboard], Vec::new())
        .await
        .unwrap();
    assert!(!clipboard.exists());
    database.pool().close().await;
}

#[tokio::test]
async fn user_given_a_replacement_renderer_when_old_retirement_finishes_then_keeps_its_storage_hold(
) {
    let (_root, database, storage) = fixture().await;
    let retired = storage.hold("main").await.unwrap();
    let retirement = storage.abort_window("main");
    let replacement = storage.hold("main").await.unwrap();
    retirement.await;

    assert_eq!(
        storage.release("main", &retired).await.unwrap_err(),
        "storage_invalid_path"
    );
    assert_eq!(
        storage
            .cleanup(vec![StorageCategory::Temporary], Vec::new())
            .await
            .unwrap_err(),
        "storage_busy"
    );
    storage.release("main", &replacement).await.unwrap();
    storage
        .cleanup(vec![StorageCategory::Temporary], Vec::new())
        .await
        .unwrap();
    database.pool().close().await;
}

#[cfg(any(unix, windows))]
#[tokio::test]
async fn user_given_an_unrelated_browser_link_when_cleaning_temporary_files_then_removes_only_the_selected_data(
) {
    for mode in ["manual", "selected", "automatic"] {
        let (root, database, storage) = fixture().await;
        let external = root.path().join("outside");
        fs::create_dir_all(&external).unwrap();
        fs::write(external.join("keep"), b"external browser lock").unwrap();
        let browser = root.path().join("data/browser-data");
        fs::create_dir_all(&browser).unwrap();
        directory_link(&external, &browser.join("SingletonLock"));
        let temporary = storage
            .cache
            .join("temporary/browser-screenshot-review.png");
        fs::create_dir_all(temporary.parent().unwrap()).unwrap();
        fs::write(&temporary, b"unused screenshot").unwrap();
        old(&temporary);

        let result = match mode {
            "selected" => selected_cleanup(&storage, vec![StorageCategory::Temporary]).await,
            "automatic" => {
                let _lease = storage.exclusive().await.unwrap();
                let _database = database.maintenance().await.unwrap();
                storage
                    .cleanup_unlocked(vec![StorageCategory::Temporary], Vec::new(), false, true)
                    .await
            }
            _ => {
                storage
                    .cleanup(vec![StorageCategory::Temporary], Vec::new())
                    .await
            }
        }
        .unwrap_or_else(|error| panic!("{mode} cleanup failed: {error}"));
        assert!(!temporary.exists(), "{mode} leaves selected data behind");
        assert_eq!(result.removed_files, 1);
        assert!(result
            .summary
            .warnings
            .contains(&"storage_scan_incomplete".to_string()));
        assert_eq!(
            fs::read(external.join("keep")).unwrap(),
            b"external browser lock"
        );
        database.pool().close().await;
    }
}

#[tokio::test]
async fn user_given_an_unrelated_window_closing_when_retaining_a_draft_then_keeps_its_file() {
    let (_root, database, storage) = fixture().await;
    let clipboard = storage.cache.join("clipboard/123.png");
    fs::create_dir_all(clipboard.parent().unwrap()).unwrap();
    fs::write(&clipboard, b"retained draft image").unwrap();
    old(&clipboard);
    let hold = storage.hold("main").await.unwrap();
    let activities = storage.activities.lock().await;
    let pinning = storage.pin_paths("main", vec![clipboard.clone()]);
    tokio::pin!(pinning);
    assert!(futures::poll!(pinning.as_mut()).is_pending());
    let retirement = storage.abort_window("settings");
    drop(activities);
    let pin = pinning.await.unwrap();
    retirement.await;
    storage.release("main", &hold).await.unwrap();
    storage
        .cleanup(vec![StorageCategory::Clipboard], Vec::new())
        .await
        .unwrap();
    assert_eq!(fs::read(&clipboard).unwrap(), b"retained draft image");
    storage.release("main", &pin).await.unwrap();
    database.pool().close().await;
}

#[tokio::test]
async fn user_given_a_retired_renderer_when_retaining_new_files_then_refuses_the_abandoned_hold() {
    let (_root, database, storage) = fixture().await;
    storage.hold("main").await.unwrap();
    let retirement = storage.abort_window("main");
    assert_eq!(
        storage.pin_paths("main", Vec::new()).await.unwrap_err(),
        "storage_busy"
    );
    retirement.await;
    storage
        .cleanup(vec![StorageCategory::Temporary], Vec::new())
        .await
        .unwrap();
    database.pool().close().await;
}

#[cfg(any(unix, windows))]
#[tokio::test]
async fn user_given_an_unrelated_recording_redirect_when_cleanup_finishes_then_keeps_its_result_and_reports_incomplete_usage(
) {
    let (root, database, storage) = fixture().await;
    let external = root.path().join("outside");
    fs::create_dir_all(&external).unwrap();
    fs::write(external.join("keep"), b"external recording").unwrap();
    let recordings = root.path().join("recordings");
    directory_link(&external, &recordings);
    sqlx::query("INSERT INTO settings(key,value) VALUES('computer_use.recording_directory', ?)")
        .bind(recordings.to_string_lossy().as_ref())
        .execute(database.pool())
        .await
        .unwrap();
    let temporary = storage
        .cache
        .join("temporary/browser-screenshot-review.png");
    fs::create_dir_all(temporary.parent().unwrap()).unwrap();
    fs::write(&temporary, b"unused screenshot").unwrap();
    old(&temporary);

    let result = storage
        .cleanup(vec![StorageCategory::Temporary], Vec::new())
        .await
        .unwrap();
    assert_eq!(result.removed_files, 1);
    assert_eq!(result.failed_files, 0);
    assert!(!temporary.exists());
    assert!(result
        .summary
        .warnings
        .contains(&"storage_scan_incomplete".to_string()));
    assert_eq!(
        fs::read(external.join("keep")).unwrap(),
        b"external recording"
    );
    database.pool().close().await;
}

#[cfg(any(unix, windows))]
#[tokio::test]
async fn user_given_a_link_in_the_selected_root_when_cleaning_then_preserves_all_files() {
    for selected in [false, true] {
        let (root, database, storage) = fixture().await;
        let external = root.path().join("outside");
        fs::create_dir_all(&external).unwrap();
        fs::write(
            external.join("browser-screenshot-keep.png"),
            b"external file",
        )
        .unwrap();
        let temporary = storage.cache.join("temporary");
        fs::create_dir_all(&temporary).unwrap();
        let owned = temporary.join("browser-screenshot-owned.png");
        fs::write(&owned, b"owned file").unwrap();
        old(&owned);
        directory_link(&external, &temporary.join("redirect"));

        let error = if selected {
            selected_cleanup(&storage, vec![StorageCategory::Temporary]).await
        } else {
            storage
                .cleanup(vec![StorageCategory::Temporary], Vec::new())
                .await
        }
        .unwrap_err();
        assert_eq!(error, "storage_scan_incomplete");
        assert_eq!(fs::read(owned).unwrap(), b"owned file");
        assert_eq!(
            fs::read(external.join("browser-screenshot-keep.png")).unwrap(),
            b"external file"
        );
        database.pool().close().await;
    }
}

#[tokio::test]
async fn user_given_a_prompt_with_only_an_attachment_id_when_cleaning_unused_files_then_keeps_its_bytes(
) {
    let (root, database, storage) = fixture().await;
    let original = root.path().join("original.png");
    fs::write(&original, b"prompt attachment").unwrap();
    let (attachment, cached) = attach(&database, &storage, &original).await;
    sqlx::query(
        "INSERT INTO session_turns(task_id,prompt_snapshot_json) VALUES('retained-prompt', ?)",
    )
    .bind(serde_json::json!({"attachments":[{"attachmentId":attachment,"hash":null}]}).to_string())
    .execute(database.pool())
    .await
    .unwrap();

    storage
        .cleanup(vec![StorageCategory::Attachments], Vec::new())
        .await
        .unwrap();
    assert_eq!(fs::read(cached).unwrap(), b"prompt attachment");
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM attachments WHERE id = ?")
            .bind(attachment)
            .fetch_one(database.pool())
            .await
            .unwrap(),
        1
    );
    database.pool().close().await;
}
