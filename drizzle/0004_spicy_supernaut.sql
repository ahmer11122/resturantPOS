CREATE TABLE `cash_drawer_moves` (
	`id` text PRIMARY KEY NOT NULL,
	`branch_id` text NOT NULL,
	`shift_id` text NOT NULL,
	`kind` text NOT NULL,
	`amount` integer DEFAULT 0 NOT NULL,
	`reason` text DEFAULT '' NOT NULL,
	`expense_id` text,
	`actor_id` text NOT NULL,
	`approved_by_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`branch_id`) REFERENCES `branches`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`shift_id`) REFERENCES `shifts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`actor_id`) REFERENCES `staff_members`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`approved_by_id`) REFERENCES `staff_members`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `idx_cash_drawer_moves_shift` ON `cash_drawer_moves` (`shift_id`);--> statement-breakpoint
CREATE TABLE `customer_credit_payments` (
	`id` text PRIMARY KEY NOT NULL,
	`branch_id` text NOT NULL,
	`shift_id` text,
	`customer_id` text NOT NULL,
	`amount` integer NOT NULL,
	`method` text NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	`actor_id` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`branch_id`) REFERENCES `branches`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`shift_id`) REFERENCES `shifts`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`actor_id`) REFERENCES `staff_members`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE INDEX `idx_customer_credit_payments_customer_created` ON `customer_credit_payments` (`customer_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `gift_vouchers` (
	`code` text PRIMARY KEY NOT NULL,
	`branch_id` text NOT NULL,
	`initial_value` integer NOT NULL,
	`remaining_value` integer NOT NULL,
	`active` integer DEFAULT 1 NOT NULL,
	`expires_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`branch_id`) REFERENCES `branches`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_gift_vouchers_branch_active` ON `gift_vouchers` (`branch_id`,`active`);--> statement-breakpoint
CREATE TABLE `order_payments` (
	`id` text PRIMARY KEY NOT NULL,
	`order_id` text NOT NULL,
	`branch_id` text NOT NULL,
	`shift_id` text NOT NULL,
	`method` text NOT NULL,
	`voucher_code` text,
	`amount` integer NOT NULL,
	`tendered` integer,
	`reference_no` text DEFAULT '' NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`branch_id`) REFERENCES `branches`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`shift_id`) REFERENCES `shifts`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`voucher_code`) REFERENCES `gift_vouchers`(`code`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `idx_order_payments_order` ON `order_payments` (`order_id`);--> statement-breakpoint
CREATE INDEX `idx_order_payments_shift` ON `order_payments` (`shift_id`);--> statement-breakpoint
CREATE INDEX `idx_order_payments_branch_created` ON `order_payments` (`branch_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `order_refunds` (
	`id` text PRIMARY KEY NOT NULL,
	`order_id` text NOT NULL,
	`branch_id` text NOT NULL,
	`shift_id` text NOT NULL,
	`original_payment_id` text,
	`amount` integer NOT NULL,
	`method` text NOT NULL,
	`reason` text NOT NULL,
	`actor_id` text NOT NULL,
	`approved_by_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`branch_id`) REFERENCES `branches`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`shift_id`) REFERENCES `shifts`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`original_payment_id`) REFERENCES `order_payments`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`actor_id`) REFERENCES `staff_members`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`approved_by_id`) REFERENCES `staff_members`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `idx_order_refunds_order` ON `order_refunds` (`order_id`);--> statement-breakpoint
CREATE INDEX `idx_order_refunds_shift` ON `order_refunds` (`shift_id`);--> statement-breakpoint
CREATE TABLE `promo_codes` (
	`code` text PRIMARY KEY NOT NULL,
	`branch_id` text NOT NULL,
	`discount_pct` real NOT NULL,
	`max_discount` integer,
	`min_order` integer DEFAULT 0 NOT NULL,
	`active` integer DEFAULT 1 NOT NULL,
	`expires_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`branch_id`) REFERENCES `branches`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_promo_codes_branch_active` ON `promo_codes` (`branch_id`,`active`);--> statement-breakpoint
CREATE TABLE `shifts` (
	`id` text PRIMARY KEY NOT NULL,
	`branch_id` text NOT NULL,
	`shift_kind` text DEFAULT 'day' NOT NULL,
	`business_date` text NOT NULL,
	`opened_by_id` text NOT NULL,
	`closed_by_id` text,
	`opened_at` integer NOT NULL,
	`closed_at` integer,
	`opening_float` integer DEFAULT 0 NOT NULL,
	`expected_cash` integer DEFAULT 0 NOT NULL,
	`counted_cash` integer,
	`variance` integer,
	`status` text DEFAULT 'open' NOT NULL,
	`notes` text DEFAULT '' NOT NULL,
	FOREIGN KEY (`branch_id`) REFERENCES `branches`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`opened_by_id`) REFERENCES `staff_members`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`closed_by_id`) REFERENCES `staff_members`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_shifts_open_branch` ON `shifts` (`branch_id`) WHERE "shifts"."status" = 'open';--> statement-breakpoint
CREATE INDEX `idx_shifts_branch_bdate` ON `shifts` (`branch_id`,`business_date`);