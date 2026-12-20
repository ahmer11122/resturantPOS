CREATE TABLE `qr_orders` (
	`id` text PRIMARY KEY NOT NULL,
	`branch_id` text NOT NULL,
	`order_no` integer NOT NULL,
	`table_no` text NOT NULL,
	`guests` integer DEFAULT 2 NOT NULL,
	`waiter_name` text,
	`guest_name` text DEFAULT '' NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	`lines_json` text DEFAULT '[]' NOT NULL,
	`total` integer DEFAULT 0 NOT NULL,
	`status` text DEFAULT 'waiting' NOT NULL,
	`decline_reason` text,
	`linked_order_id` text,
	`decided_by_id` text,
	`created_at` integer NOT NULL,
	`decided_at` integer,
	FOREIGN KEY (`branch_id`) REFERENCES `branches`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`linked_order_id`) REFERENCES `orders`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`decided_by_id`) REFERENCES `staff_members`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `idx_qr_orders_branch_table_created` ON `qr_orders` (`branch_id`,`table_no`,`created_at`);--> statement-breakpoint
CREATE TABLE `qr_requests` (
	`id` text PRIMARY KEY NOT NULL,
	`branch_id` text NOT NULL,
	`table_no` text NOT NULL,
	`kind` text NOT NULL,
	`waiter_name` text,
	`done` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`branch_id`) REFERENCES `branches`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_qr_requests_branch_table_done` ON `qr_requests` (`branch_id`,`table_no`,`done`);