ALTER TABLE `llm_metadata` ADD `model_type` text;
--> statement-breakpoint
-- Older caches discarded types; their ETag cannot validate the new projection.
DELETE FROM statistics WHERE key IN ('model_metadata_source_etag', 'model_metadata_last_checked_at');
