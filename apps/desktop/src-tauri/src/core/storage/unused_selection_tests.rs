use super::*;

#[tokio::test]
async fn user_given_unused_files_when_narrowing_their_dates_then_preserves_referenced_and_newer_files(
) {
    let (root, database, storage) = fixture().await;
    let directory = root.path().join("cache/attachments/images");
    let paths: Vec<_> = ['a', 'b', 'c']
        .into_iter()
        .map(|letter| {
            directory
                .join(letter.to_string().repeat(3))
                .join(letter.to_string().repeat(64))
        })
        .collect();
    for path in &paths {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, b"image").unwrap();
    }
    old(&paths[0]);
    old(&paths[1]);
    let selection = serde_json::from_value(serde_json::json!({
        "unused":true,"categories":["attachments"],"parts":{"attachments":["images"]},
        "unusedScopes":{"attachments":["images"]},"itemPeriods":{"images":[{"start":0,"end":1000}]}
    }))
    .unwrap();
    let result = storage
        .cleanup_selected(
            selection,
            vec![paths[0].clone()],
            storage.exclusive().await.unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(result.removed_files, 1);
    assert!(paths[0].exists());
    assert!(!paths[1].exists());
    assert!(paths[2].exists());
    database.pool().close().await;
}

#[tokio::test]
async fn user_given_mixed_files_when_scanning_then_sees_unused_counts_in_each_part_and_file() {
    let (root, database, storage) = fixture().await;
    let directory = root.path().join("cache/attachments/images");
    fs::create_dir_all(&directory).unwrap();
    let unused = directory.join("aaa").join("a".repeat(64));
    let protected = directory.join("bbb").join("b".repeat(64));
    fs::create_dir_all(unused.parent().unwrap()).unwrap();
    fs::create_dir_all(protected.parent().unwrap()).unwrap();
    fs::write(&unused, vec![1; 8192]).unwrap();
    fs::write(&protected, vec![2; 8192]).unwrap();
    let summary =
        serde_json::to_value(storage.scan(vec![protected.clone()]).await.unwrap()).unwrap();
    let images = summary["categories"]
        .as_array()
        .unwrap()
        .iter()
        .find(|category| category["id"] == "attachments")
        .unwrap()["parts"]
        .as_array()
        .unwrap()
        .iter()
        .find(|part| part["id"] == "images")
        .unwrap();
    assert_eq!(images["unusedFileCount"], 1);
    assert!(images["reclaimableBytes"].as_u64().unwrap() > 0);
    let page = storage
        .list_items(
            serde_json::from_value(serde_json::json!({"category":"attachments","part":"images"}))
                .unwrap(),
            vec![protected],
        )
        .await
        .unwrap();
    let page = serde_json::to_value(page).unwrap();
    assert_eq!(page["unusedTotal"], 1);
    for item in page["items"].as_array().unwrap() {
        assert_eq!(item["unused"], item["name"] == "a".repeat(64));
    }
    database.pool().close().await;
}

#[tokio::test]
async fn user_given_zero_byte_and_recent_files_when_selecting_unused_then_keeps_recent_and_unknown_files(
) {
    let (root, database, storage) = fixture().await;
    let directory = root.path().join("cache/clipboard");
    fs::create_dir_all(&directory).unwrap();
    let unused = directory.join("1.png");
    let recent = directory.join("2.png");
    let unknown = directory.join("notes.txt");
    fs::write(&unused, b"").unwrap();
    fs::write(&recent, b"recent").unwrap();
    fs::write(&unknown, b"unknown").unwrap();
    old(&unused);
    old(&unknown);
    let summary = storage.scan(Vec::new()).await.unwrap();
    let clipboard = summary
        .categories
        .iter()
        .find(|category| category.id == StorageCategory::Clipboard)
        .unwrap();
    assert_eq!(clipboard.unused_file_count, 1);
    let selection = serde_json::from_value(serde_json::json!({
        "unused":true,"categories":["clipboard"],"parts":{"clipboard":["unreferenced"]},
        "unusedScopes":{"clipboard":["unreferenced"]}
    }))
    .unwrap();
    let result = storage
        .cleanup_selected(selection, Vec::new(), storage.exclusive().await.unwrap())
        .await
        .unwrap();
    assert_eq!(result.removed_files, 1);
    assert!(!unused.exists());
    assert!(recent.exists());
    assert!(unknown.exists());
    database.pool().close().await;
}

#[tokio::test]
async fn user_given_invalid_unused_scopes_when_confirming_then_rejects_before_deleting_any_files() {
    let (root, database, storage) = fixture().await;
    let logs = root.path().join("logs");
    fs::create_dir_all(&logs).unwrap();
    let retained = logs.join("TouchAI_sample.log");
    fs::write(&retained, b"keep log").unwrap();
    for (scope, categories, error) in [
        (
            serde_json::json!({"logs":["activity"]}),
            serde_json::json!(["logs"]),
            "storage_invalid_path",
        ),
        (
            serde_json::json!({"attachments":["images"]}),
            serde_json::json!(["logs"]),
            "storage_invalid_path",
        ),
        (
            serde_json::json!({"database":["settings"]}),
            serde_json::json!(["logs", "database"]),
            "storage_settings_protected",
        ),
    ] {
        let selection = serde_json::from_value(
            serde_json::json!({"unused":true,"categories":categories,"unusedScopes":scope}),
        )
        .unwrap();
        assert_eq!(
            storage
                .cleanup_selected(selection, Vec::new(), storage.exclusive().await.unwrap())
                .await
                .unwrap_err(),
            error
        );
        assert!(retained.exists());
    }
    database.pool().close().await;
}

#[tokio::test]
async fn user_given_unused_scopes_when_excluding_one_file_then_keeps_used_files_and_unselected_parts(
) {
    let (root, database, storage) = fixture().await;
    let directory = root.path().join("cache/attachments/images");
    fs::create_dir_all(&directory).unwrap();
    let paths: Vec<_> = ['a', 'b', 'c']
        .into_iter()
        .map(|letter| {
            directory
                .join(letter.to_string().repeat(3))
                .join(letter.to_string().repeat(64))
        })
        .collect();
    for (index, path) in paths.iter().enumerate() {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, vec![index as u8; 8192]).unwrap();
    }
    let documents = root.path().join("cache/attachments/files/ddd");
    fs::create_dir_all(&documents).unwrap();
    let document = documents.join("d".repeat(64));
    fs::write(&document, b"keep document").unwrap();
    let page = storage
        .list_items(
            serde_json::from_value(serde_json::json!({"category":"attachments","part":"images"}))
                .unwrap(),
            vec![paths[0].clone()],
        )
        .await
        .unwrap();
    let excluded = &page
        .items
        .iter()
        .find(|item| item.name == "b".repeat(64))
        .unwrap()
        .id;
    let selection = serde_json::from_value(serde_json::json!({
        "unused":true,"categories":["attachments"],"parts":{"attachments":["images"]},
        "unusedScopes":{"attachments":["images"]},"excludedItems":{"images":[excluded]}
    }))
    .expect("supported unused subset");
    let result = storage
        .cleanup_selected(
            selection,
            vec![paths[0].clone()],
            storage.exclusive().await.unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(result.failed_files, 0);
    assert_eq!(result.removed_files, 1);
    assert!(paths[0].exists());
    assert!(paths[1].exists());
    assert!(!paths[2].exists());
    assert!(document.exists());
    database.pool().close().await;
}
