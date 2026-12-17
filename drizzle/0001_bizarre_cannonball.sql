CREATE TABLE `approval_tokens` (
	`token_hash` text PRIMARY KEY NOT NULL,
	`branch_id` text NOT NULL,
	`requested_by_id` text NOT NULL,
	`approved_by_id` text NOT NULL,
	`action` text NOT NULL,
	`entity_id` text,
	`max_amount` integer,
	`approved_params_json` text DEFAULT '{}' NOT NULL,
	`used_at` integer,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`branch_id`) REFERENCES `branches`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`requested_by_id`) REFERENCES `staff_members`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`approved_by_id`) REFERENCES `staff_members`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_approval_expires` ON `approval_tokens` (`expires_at`);--> statement-breakpoint
CREATE TABLE `audit_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`branch_id` text NOT NULL,
	`actor_id` text,
	`approved_by_id` text,
	`kind` text NOT NULL,
	`entity_type` text NOT NULL,
	`entity_id` text,
	`summary` text NOT NULL,
	`reason` text,
	`amount` integer,
	`meta_json` text DEFAULT '{}' NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`branch_id`) REFERENCES `branches`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`actor_id`) REFERENCES `staff_members`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`approved_by_id`) REFERENCES `staff_members`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `idx_audit_branch_created` ON `audit_logs` (`branch_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `sessions` (
	`token_hash` text PRIMARY KEY NOT NULL,
	`member_id` text NOT NULL,
	`branch_id` text NOT NULL,
	`locked` integer DEFAULT 0 NOT NULL,
	`device_label` text DEFAULT '' NOT NULL,
	`expires_at` integer NOT NULL,
	`last_seen_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`member_id`) REFERENCES `staff_members`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`branch_id`) REFERENCES `branches`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_sessions_member` ON `sessions` (`member_id`);--> statement-breakpoint
CREATE INDEX `idx_sessions_expires` ON `sessions` (`expires_at`);--> statement-breakpoint
CREATE TABLE `staff_members` (
	`id` text PRIMARY KEY NOT NULL,
	`branch_id` text NOT NULL,
	`emp_id` text NOT NULL,
	`name` text NOT NULL,
	`phone` text DEFAULT '' NOT NULL,
	`title` text DEFAULT '' NOT NULL,
	`photo_url` text DEFAULT '' NOT NULL,
	`role` text NOT NULL,
	`workplace_station` text DEFAULT '' NOT NULL,
	`kds_station` text,
	`team` text NOT NULL,
	`hourly_rate` integer DEFAULT 0 NOT NULL,
	`pin_hash` text,
	`pin_length` integer DEFAULT 4 NOT NULL,
	`extra_perms_json` text DEFAULT '[]' NOT NULL,
	`revoked_perms_json` text DEFAULT '[]' NOT NULL,
	`active` integer DEFAULT 1 NOT NULL,
	`joined_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`branch_id`) REFERENCES `branches`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `staff_members_emp_id_unique` ON `staff_members` (`emp_id`);--> statement-breakpoint
CREATE INDEX `idx_staff_branch_active` ON `staff_members` (`branch_id`,`active`);