CREATE TABLE `kb_item` (
	`id` text PRIMARY KEY NOT NULL,
	`site_instance` text NOT NULL,
	`object_key` text NOT NULL,
	`target_key` text NOT NULL,
	`title` text NOT NULL,
	`author` text,
	`body` text,
	`body_origin` text,
	`content_hash` text,
	`note` text,
	`coverage` text NOT NULL,
	`open_url` text NOT NULL,
	`open_precision` text NOT NULL,
	`selector_kind` text,
	`selector_value` text,
	`saved_at` text DEFAULT (datetime('now')) NOT NULL,
	`updated_at` text DEFAULT (datetime('now')) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `kb_item_identity_unique` ON `kb_item` (`site_instance`,`object_key`,`target_key`);--> statement-breakpoint
CREATE INDEX `kb_item_saved_at_idx` ON `kb_item` (`saved_at`);