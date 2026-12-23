CREATE TABLE `notification_reads` (
	`notification_id` text NOT NULL,
	`member_id` text NOT NULL,
	`read_at` integer,
	`dismissed_at` integer,
	PRIMARY KEY(`notification_id`, `member_id`),
	FOREIGN KEY (`notification_id`) REFERENCES `notifications`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_notification_reads_member` ON `notification_reads` (`member_id`);--> statement-breakpoint
CREATE TABLE `notifications` (
	`id` text PRIMARY KEY NOT NULL,
	`branch_id` text NOT NULL,
	`kind` text NOT NULL,
	`severity` text DEFAULT 'info' NOT NULL,
	`title` text NOT NULL,
	`body` text DEFAULT '' NOT NULL,
	`href` text DEFAULT '/' NOT NULL,
	`entity_type` text DEFAULT '' NOT NULL,
	`entity_id` text DEFAULT '' NOT NULL,
	`dedup_key` text,
	`target_roles_json` text DEFAULT '[]' NOT NULL,
	`target_member_id` text,
	`created_at` integer NOT NULL,
	`resolved_at` integer,
	FOREIGN KEY (`branch_id`) REFERENCES `branches`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_notifications_branch_created` ON `notifications` (`branch_id`,`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_notifications_active_dedup` ON `notifications` (`branch_id`,`dedup_key`) WHERE "notifications"."dedup_key" IS NOT NULL AND "notifications"."resolved_at" IS NULL;--> statement-breakpoint
CREATE TABLE `attendance_punch_edits` (
	`id` text PRIMARY KEY NOT NULL,
	`branch_id` text NOT NULL,
	`punch_id` text NOT NULL,
	`member_id` text NOT NULL,
	`business_date` text NOT NULL,
	`prev_clock_in` integer,
	`prev_clock_out` integer,
	`prev_break_mins` integer DEFAULT 0 NOT NULL,
	`new_clock_in` integer,
	`new_clock_out` integer,
	`new_break_mins` integer DEFAULT 0 NOT NULL,
	`reason` text NOT NULL,
	`edited_by_id` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`branch_id`) REFERENCES `branches`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`punch_id`) REFERENCES `attendance_punches`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`member_id`) REFERENCES `staff_members`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`edited_by_id`) REFERENCES `staff_members`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE INDEX `idx_punch_edits_punch` ON `attendance_punch_edits` (`punch_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `payroll_run_items` (
	`id` text PRIMARY KEY NOT NULL,
	`run_id` text NOT NULL,
	`branch_id` text NOT NULL,
	`member_id` text NOT NULL,
	`emp_id` text NOT NULL,
	`member_name` text NOT NULL,
	`role` text NOT NULL,
	`hourly_rate` integer DEFAULT 0 NOT NULL,
	`days_worked` integer DEFAULT 0 NOT NULL,
	`leave_days` integer DEFAULT 0 NOT NULL,
	`regular_mins` integer DEFAULT 0 NOT NULL,
	`overtime_mins` integer DEFAULT 0 NOT NULL,
	`regular_pay` integer DEFAULT 0 NOT NULL,
	`overtime_pay` integer DEFAULT 0 NOT NULL,
	`advance_deduction` integer DEFAULT 0 NOT NULL,
	`gross_pay` integer DEFAULT 0 NOT NULL,
	`net_pay` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`run_id`) REFERENCES `payroll_runs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`branch_id`) REFERENCES `branches`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`member_id`) REFERENCES `staff_members`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_payroll_run_items_run_member` ON `payroll_run_items` (`run_id`,`member_id`);--> statement-breakpoint
CREATE TABLE `payroll_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`branch_id` text NOT NULL,
	`run_no` text NOT NULL,
	`from_date` text NOT NULL,
	`to_date` text NOT NULL,
	`paid_breaks` integer DEFAULT 0 NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`staff_count` integer DEFAULT 0 NOT NULL,
	`gross_total` integer DEFAULT 0 NOT NULL,
	`advances_total` integer DEFAULT 0 NOT NULL,
	`net_total` integer DEFAULT 0 NOT NULL,
	`pay_method` text DEFAULT 'bank' NOT NULL,
	`expense_id` text,
	`created_by_id` text NOT NULL,
	`paid_at` integer,
	`notes` text DEFAULT '' NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`branch_id`) REFERENCES `branches`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by_id`) REFERENCES `staff_members`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE INDEX `idx_payroll_runs_branch_created` ON `payroll_runs` (`branch_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `staff_advances` (
	`id` text PRIMARY KEY NOT NULL,
	`branch_id` text NOT NULL,
	`member_id` text NOT NULL,
	`amount` integer NOT NULL,
	`repaid_amount` integer DEFAULT 0 NOT NULL,
	`pay_method` text DEFAULT 'ledger' NOT NULL,
	`cash_drawer_move_id` text,
	`reason` text DEFAULT '' NOT NULL,
	`status` text DEFAULT 'open' NOT NULL,
	`issued_by_id` text NOT NULL,
	`business_date` text NOT NULL,
	`issued_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`branch_id`) REFERENCES `branches`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`member_id`) REFERENCES `staff_members`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`issued_by_id`) REFERENCES `staff_members`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE INDEX `idx_staff_advances_branch_member_status` ON `staff_advances` (`branch_id`,`member_id`,`status`);--> statement-breakpoint
CREATE TABLE `staff_leaves` (
	`id` text PRIMARY KEY NOT NULL,
	`branch_id` text NOT NULL,
	`member_id` text NOT NULL,
	`kind` text NOT NULL,
	`is_paid` integer DEFAULT 0 NOT NULL,
	`from_date` text NOT NULL,
	`to_date` text NOT NULL,
	`days` integer DEFAULT 1 NOT NULL,
	`reason` text DEFAULT '' NOT NULL,
	`status` text DEFAULT 'approved' NOT NULL,
	`created_by_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`branch_id`) REFERENCES `branches`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`member_id`) REFERENCES `staff_members`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by_id`) REFERENCES `staff_members`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE INDEX `idx_staff_leaves_branch_from` ON `staff_leaves` (`branch_id`,`from_date`);--> statement-breakpoint
CREATE INDEX `idx_staff_leaves_member_from` ON `staff_leaves` (`member_id`,`from_date`);--> statement-breakpoint
CREATE TABLE `delivery_zones` (
	`id` text PRIMARY KEY NOT NULL,
	`branch_id` text NOT NULL,
	`name` text NOT NULL,
	`fee` integer DEFAULT 0 NOT NULL,
	`min_order` integer DEFAULT 0 NOT NULL,
	`free_above` integer,
	`eta_mins` integer DEFAULT 35 NOT NULL,
	`active` integer DEFAULT 1 NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`branch_id`) REFERENCES `branches`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_delivery_zones_branch_active` ON `delivery_zones` (`branch_id`,`active`);--> statement-breakpoint
CREATE TABLE `loyalty_transactions` (
	`id` text PRIMARY KEY NOT NULL,
	`branch_id` text NOT NULL,
	`customer_id` text NOT NULL,
	`order_id` text,
	`kind` text NOT NULL,
	`points_delta` integer NOT NULL,
	`balance_after` integer NOT NULL,
	`rupee_value` integer DEFAULT 0 NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	`actor_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`branch_id`) REFERENCES `branches`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`actor_id`) REFERENCES `staff_members`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `idx_loyalty_tx_customer_created` ON `loyalty_transactions` (`customer_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `rider_settlements` (
	`id` text PRIMARY KEY NOT NULL,
	`branch_id` text NOT NULL,
	`shift_id` text NOT NULL,
	`rider_id` text NOT NULL,
	`business_date` text NOT NULL,
	`order_count` integer DEFAULT 0 NOT NULL,
	`expected_cash` integer DEFAULT 0 NOT NULL,
	`submitted_cash` integer DEFAULT 0 NOT NULL,
	`variance` integer DEFAULT 0 NOT NULL,
	`cash_drawer_move_id` text,
	`settled_by_id` text NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	`settled_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`branch_id`) REFERENCES `branches`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`shift_id`) REFERENCES `shifts`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`rider_id`) REFERENCES `staff_members`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`cash_drawer_move_id`) REFERENCES `cash_drawer_moves`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`settled_by_id`) REFERENCES `staff_members`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE INDEX `idx_rider_settlements_branch_shift` ON `rider_settlements` (`branch_id`,`shift_id`);--> statement-breakpoint
CREATE INDEX `idx_rider_settlements_rider_bdate` ON `rider_settlements` (`rider_id`,`business_date`);--> statement-breakpoint
ALTER TABLE `attendance_punches` ADD `note` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `customers` ADD `address` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `customers` ADD `notes` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `reservations` ADD `customer_id` text REFERENCES customers(id);--> statement-breakpoint
ALTER TABLE `reservations` ADD `linked_order_id` text;--> statement-breakpoint
ALTER TABLE `reservations` ADD `deposit_method` text;--> statement-breakpoint
ALTER TABLE `reservations` ADD `deposit_paid_at` integer;--> statement-breakpoint
ALTER TABLE `reservations` ADD `deposit_shift_id` text;--> statement-breakpoint
ALTER TABLE `reservations` ADD `deposit_applied_order_id` text;--> statement-breakpoint
ALTER TABLE `reservations` ADD `deposit_refunded_at` integer;--> statement-breakpoint
ALTER TABLE `kitchen_tickets` ADD `preparing_at` integer;--> statement-breakpoint
ALTER TABLE `kitchen_tickets` ADD `handed_at` integer;--> statement-breakpoint
ALTER TABLE `kitchen_tickets` ADD `claimed_by_id` text REFERENCES staff_members(id);--> statement-breakpoint
ALTER TABLE `kitchen_tickets` ADD `claimed_by_name` text;--> statement-breakpoint
ALTER TABLE `kitchen_tickets` ADD `claimed_at` integer;--> statement-breakpoint
ALTER TABLE `orders` ADD `delivery_zone_id` text;--> statement-breakpoint
ALTER TABLE `orders` ADD `rider_id` text REFERENCES staff_members(id);--> statement-breakpoint
ALTER TABLE `orders` ADD `dispatch_status` text;--> statement-breakpoint
ALTER TABLE `orders` ADD `assigned_at` integer;--> statement-breakpoint
ALTER TABLE `orders` ADD `dispatched_at` integer;--> statement-breakpoint
ALTER TABLE `orders` ADD `delivered_at` integer;--> statement-breakpoint
ALTER TABLE `orders` ADD `cod_expected` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `orders` ADD `cod_collected` integer;--> statement-breakpoint
ALTER TABLE `orders` ADD `delivery_notes` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `orders` ADD `rider_settlement_id` text;--> statement-breakpoint
ALTER TABLE `orders` ADD `loyalty_points_redeemed` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `orders` ADD `loyalty_discount_amount` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `orders` ADD `loyalty_points_earned` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `orders` ADD `deposit_credit_amount` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX `idx_orders_branch_dispatch` ON `orders` (`branch_id`,`dispatch_status`);--> statement-breakpoint
CREATE INDEX `idx_orders_rider_bdate` ON `orders` (`rider_id`,`business_date`);