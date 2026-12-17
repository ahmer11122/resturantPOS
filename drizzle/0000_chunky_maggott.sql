CREATE TABLE `branches` (
	`id` text PRIMARY KEY NOT NULL,
	`code` text NOT NULL,
	`name` text NOT NULL,
	`address` text DEFAULT '' NOT NULL,
	`phone` text DEFAULT '' NOT NULL,
	`opens_at` text DEFAULT '12:00' NOT NULL,
	`closes_at` text DEFAULT '01:00' NOT NULL,
	`is_open` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `branches_code_unique` ON `branches` (`code`);--> statement-breakpoint
CREATE TABLE `idempotency_keys` (
	`key` text NOT NULL,
	`branch_id` text NOT NULL,
	`route` text NOT NULL,
	`actor_id` text,
	`request_hash` text NOT NULL,
	`status_code` integer NOT NULL,
	`response_json` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`key`, `branch_id`, `route`)
);
--> statement-breakpoint
CREATE INDEX `idx_idempotency_created_at` ON `idempotency_keys` (`created_at`);--> statement-breakpoint
CREATE TABLE `sequences` (
	`key` text PRIMARY KEY NOT NULL,
	`value` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE `settings` (
	`id` text PRIMARY KEY NOT NULL,
	`branch_id` text NOT NULL,
	`restaurant_name` text DEFAULT 'Spice Route' NOT NULL,
	`legal_name` text DEFAULT 'Spice Route Foods (Pvt) Ltd' NOT NULL,
	`phone` text DEFAULT '' NOT NULL,
	`email` text DEFAULT '' NOT NULL,
	`ntn` text DEFAULT '' NOT NULL,
	`pra_no` text DEFAULT '' NOT NULL,
	`logo_url` text DEFAULT '' NOT NULL,
	`day_closes_at` text DEFAULT '04:00' NOT NULL,
	`deduct_on` text DEFAULT 'sent' NOT NULL,
	`tax_authority` text DEFAULT 'PRA' NOT NULL,
	`tax_cash_bps` integer DEFAULT 1600 NOT NULL,
	`tax_card_bps` integer DEFAULT 500 NOT NULL,
	`tax_inclusive` integer DEFAULT 0 NOT NULL,
	`service_enabled` integer DEFAULT 0 NOT NULL,
	`service_rate_bps` integer DEFAULT 500 NOT NULL,
	`service_on_json` text DEFAULT '["dine"]' NOT NULL,
	`delivery_fee` integer DEFAULT 150 NOT NULL,
	`free_delivery_above` integer DEFAULT 2500 NOT NULL,
	`packaging_enabled` integer DEFAULT 1 NOT NULL,
	`packaging_fee` integer DEFAULT 50 NOT NULL,
	`round_mode` text DEFAULT '5' NOT NULL,
	`receipt_config_json` text DEFAULT '{}' NOT NULL,
	`security_config_json` text DEFAULT '{}' NOT NULL,
	`prefs_json` text DEFAULT '{}' NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`branch_id`) REFERENCES `branches`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `settings_branch_id_unique` ON `settings` (`branch_id`);