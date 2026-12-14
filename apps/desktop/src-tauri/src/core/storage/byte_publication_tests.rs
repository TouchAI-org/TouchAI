use super::*;
use image::{DynamicImage, ImageFormat, RgbaImage};
use sha2::Digest;
use std::io::Cursor;

fn png(width: u32, height: u32) -> Vec<u8> {
    let image = RgbaImage::from_fn(width, height, |x, y| {
        image::Rgba([(x % 251) as u8, (y % 241) as u8, ((x + y) % 239) as u8, 255])
    });
    let mut encoded = Vec::new();
    DynamicImage::ImageRgba8(image)
        .write_to(&mut Cursor::new(&mut encoded), ImageFormat::Png)
        .expect("fixture PNG");
    encoded
}

#[tokio::test]
async fn user_given_generated_bytes_when_publishing_again_then_reuses_verified_immutable_content() {
    let (_root, database, storage) = fixture().await;
    let bytes = b"original bytes";
    let first = storage
        .publish_bytes("image".into(), bytes.to_vec(), None)
        .await
        .expect("publish");
    let second = storage
        .publish_bytes("image".into(), bytes.to_vec(), None)
        .await
        .expect("reuse");
    assert_eq!(first.path, second.path);
    assert_eq!(first.hash, second.hash);
    assert_eq!(first.size, bytes.len() as u64);
    assert_eq!(fs::read(&first.path).expect("original"), bytes);
    assert!(fs::metadata(&first.path)
        .expect("original metadata")
        .permissions()
        .readonly());
    assert_eq!(
        fs::read_dir(storage.cache.join("attachments/.staging"))
            .expect("staging")
            .count(),
        0
    );
    database.pool().close().await;
}

#[tokio::test]
async fn user_given_a_published_image_when_previewing_then_reuses_a_bounded_cache_file() {
    let (_root, database, storage) = fixture().await;
    let published = storage
        .publish_bytes("image".into(), png(2048, 1024), None)
        .await
        .expect("publish");
    let first = storage
        .image_preview(&published.hash)
        .await
        .expect("first preview");
    let path = PathBuf::from(&first);
    assert!(
        path.starts_with(storage.cache.join("thumbnails")),
        "{}",
        &first[..first.len().min(64)]
    );
    let preview =
        image::load_from_memory(&fs::read(&path).expect("cached preview")).expect("preview image");
    assert_eq!((preview.width(), preview.height()), (512, 256));

    let original = PathBuf::from(&published.path);
    files::make_writable(&original).expect("writable original");
    fs::remove_file(&original).expect("remove original");
    let second = storage
        .image_preview(&published.hash)
        .await
        .expect("cached preview without the original");
    assert_eq!(second, first);
    database.pool().close().await;
}

#[tokio::test]
async fn user_given_a_damaged_preview_cache_when_previewing_then_rebuilds_a_bounded_image() {
    let (_root, database, storage) = fixture().await;
    let published = storage
        .publish_bytes("image".into(), png(2048, 1024), None)
        .await
        .expect("publish");
    let first = storage
        .image_preview(&published.hash)
        .await
        .expect("first preview");
    let path = PathBuf::from(&first);
    let damaged = [Vec::new(), b"not a preview".to_vec(), png(600, 10)];

    for bytes in damaged {
        fs::write(&path, bytes).expect("damage preview cache");
        let rebuilt = storage
            .image_preview(&published.hash)
            .await
            .expect("rebuild preview");
        assert_eq!(rebuilt, first);
        let preview =
            image::load_from_memory(&fs::read(&path).expect("rebuilt preview")).expect("preview");
        assert_eq!((preview.width(), preview.height()), (512, 256));
    }
    database.pool().close().await;
}

#[tokio::test]
async fn user_given_a_damaged_preview_cache_when_previewing_concurrently_then_every_request_returns_the_repaired_image(
) {
    let (_root, database, storage) = fixture().await;
    let published = storage
        .publish_bytes("image".into(), png(2048, 1024), None)
        .await
        .expect("publish");
    let first = storage
        .image_preview(&published.hash)
        .await
        .expect("first preview");
    let path = PathBuf::from(&first);
    fs::write(&path, b"not a preview").expect("damage preview cache");

    let previews = futures::future::join_all((0..4).map(|_| {
        let storage = storage.clone();
        let hash = published.hash.clone();
        async move { storage.image_preview(&hash).await }
    }))
    .await;
    for preview in previews {
        assert_eq!(preview.expect("repaired preview"), first);
    }
    let preview =
        image::load_from_memory(&fs::read(&path).expect("repaired cache")).expect("preview");
    assert_eq!((preview.width(), preview.height()), (512, 256));
    database.pool().close().await;
}

#[tokio::test]
async fn user_given_a_corrupt_hash_target_when_publishing_bytes_then_keeps_the_file_and_can_publish_other_content(
) {
    let (_root, database, storage) = fixture().await;
    let bytes = b"original bytes";
    let hash = files::hex_digest(&sha2::Sha256::digest(bytes));
    let target = files::attachment_path(&storage.cache, "image", &hash).expect("path");
    fs::create_dir_all(target.parent().expect("parent")).expect("shard");
    fs::write(&target, b"damaged").expect("corrupt fixture");
    assert_eq!(
        storage
            .publish_bytes("image".into(), bytes.to_vec(), None)
            .await
            .expect_err("corruption"),
        "storage_corrupt_attachment"
    );
    assert_eq!(fs::read(target).expect("preserved"), b"damaged");
    let valid = storage
        .publish_bytes("file".into(), b"different bytes".to_vec(), None)
        .await
        .expect("recovery");
    assert_eq!(fs::read(valid.path).expect("recovered"), b"different bytes");
    database.pool().close().await;
}

#[tokio::test]
async fn user_given_a_source_alias_when_publishing_normalized_bytes_then_does_not_change_an_external_file(
) {
    let (root, database, storage) = fixture().await;
    let source = root.path().join("original.png");
    fs::write(&source, b"external original").expect("source");
    let result = storage
        .publish_bytes("image".into(), b"normalized".to_vec(), Some(source.clone()))
        .await
        .expect("publish");
    assert_eq!(
        fs::read(result.path).expect("normalized original"),
        b"normalized"
    );
    assert_eq!(
        fs::read(source).expect("external unchanged"),
        b"external original"
    );
    database.pool().close().await;
}

#[tokio::test]
async fn user_given_a_failed_destination_when_publishing_bytes_then_leaves_no_staging_files() {
    let (_root, database, storage) = fixture().await;
    let bytes = b"failed publication";
    let hash = files::hex_digest(&sha2::Sha256::digest(bytes));
    let target = files::attachment_path(&storage.cache, "image", &hash).expect("path");
    fs::create_dir_all(target.parent().expect("shard").parent().expect("bucket")).expect("bucket");
    fs::write(target.parent().expect("shard"), b"not a directory").expect("blocked shard");
    assert!(storage
        .publish_bytes("image".into(), bytes.to_vec(), None)
        .await
        .is_err());
    let staging = storage.cache.join("attachments/.staging");
    assert!(!staging.exists() || fs::read_dir(staging).expect("staging").count() == 0);
    database.pool().close().await;
}

#[cfg(any(unix, windows))]
#[tokio::test]
async fn user_given_a_redirected_staging_directory_when_publishing_then_cannot_write_outside_the_cache(
) {
    let (root, database, storage) = fixture().await;
    let outside = root.path().join("outside");
    fs::create_dir_all(&outside).expect("outside");
    fs::create_dir_all(storage.cache.join("attachments")).expect("attachments");
    directory_link(&outside, &storage.cache.join("attachments/.staging"));
    assert_eq!(
        storage
            .publish_bytes("image".into(), b"original".to_vec(), None)
            .await
            .expect_err("redirect rejected"),
        "storage_invalid_path"
    );
    assert_eq!(fs::read_dir(outside).expect("outside").count(), 0);
    database.pool().close().await;
}

#[tokio::test]
async fn user_given_busy_publication_when_sending_another_original_then_gets_backpressure_and_can_retry_after_release(
) {
    let (_root, database, storage) = fixture().await;
    let permits = storage
        .publication_requests
        .acquire_many(32)
        .await
        .expect("busy fixture");
    assert_eq!(
        storage
            .publish_bytes("image".into(), b"original".to_vec(), None)
            .await
            .expect_err("bounded work"),
        "storage_busy"
    );
    drop(permits);
    let result = storage
        .publish_bytes("image".into(), b"original".to_vec(), None)
        .await
        .expect("available");
    assert_eq!(fs::read(result.path).expect("original"), b"original");
    database.pool().close().await;
}

#[tokio::test]
async fn user_given_four_images_when_publishing_together_then_keeps_every_original() {
    let (_root, database, storage) = fixture().await;
    let originals = [b"first", b"other", b"third", b"final"];
    let results = futures::future::join_all(
        originals
            .iter()
            .map(|bytes| storage.publish_bytes("image".into(), bytes.to_vec(), None)),
    )
    .await;
    for (result, original) in results.into_iter().zip(originals) {
        assert_eq!(
            fs::read(result.expect("published").path).expect("original"),
            original
        );
    }
    database.pool().close().await;
}

#[tokio::test]
async fn user_given_full_publication_memory_when_sending_more_bytes_then_can_publish_after_memory_is_released(
) {
    let (_root, database, storage) = fixture().await;
    let budget = storage
        .publication_bytes
        .acquire_many((2 * MAX_ATTACHMENT_BYTES) as u32)
        .await
        .expect("full byte budget");
    assert_eq!(
        storage
            .publish_bytes("image".into(), b"original".to_vec(), None)
            .await
            .expect_err("bounded bytes"),
        "storage_busy"
    );
    drop(budget);
    let result = storage
        .publish_bytes("image".into(), b"original".to_vec(), None)
        .await
        .expect("available");
    assert_eq!(fs::read(result.path).expect("original"), b"original");
    database.pool().close().await;
}
