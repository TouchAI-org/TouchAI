INSERT INTO main.kb_item (
    id, site_instance, object_key, target_key, title, author, body, body_origin,
    content_hash, note, coverage, open_url, open_precision, selector_kind,
    selector_value, original_path, original_mime, original_bytes, original_sha256, saved_at, updated_at
)
SELECT
    id, site_instance, object_key, target_key, title, author, body, body_origin,
    content_hash, note, coverage, open_url, open_precision, selector_kind,
    selector_value, original_path, original_mime, original_bytes, original_sha256, saved_at, updated_at
FROM imported.kb_item
WHERE true
ON CONFLICT(site_instance, object_key, target_key) DO NOTHING;
