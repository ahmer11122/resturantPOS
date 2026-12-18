CREATE TABLE `printers` (
	`id` text PRIMARY KEY NOT NULL,
	`branch_id` text NOT NULL,
	`name` text NOT NULL,
	`link_type` text DEFAULT 'LAN' NOT NULL,
	`address` text DEFAULT '' NOT NULL,
	`paper_width` integer DEFAULT 80 NOT NULL,
	`prints` text DEFAULT 'Kitchen' NOT NULL,
	`kick_drawer` integer DEFAULT 0 NOT NULL,
	`enabled` integer DEFAULT 1 NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`branch_id`) REFERENCES `branches`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_printers_branch` ON `printers` (`branch_id`);