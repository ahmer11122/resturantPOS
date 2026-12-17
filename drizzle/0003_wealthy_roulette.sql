CREATE TABLE `customers` (
	`id` text PRIMARY KEY NOT NULL,
	`home_branch_id` text NOT NULL,
	`name` text NOT NULL,
	`phone` text NOT NULL,
	`area` text DEFAULT '' NOT NULL,
	`credit_limit` integer DEFAULT 10000 NOT NULL,
	`credit_balance` integer DEFAULT 0 NOT NULL,
	`loyalty_points` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`home_branch_id`) REFERENCES `branches`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `customers_phone_unique` ON `customers` (`phone`);--> statement-breakpoint
CREATE TABLE `dining_tables` (
	`id` text PRIMARY KEY NOT NULL,
	`branch_id` text NOT NULL,
	`area_id` text NOT NULL,
	`table_no` text NOT NULL,
	`seats` integer DEFAULT 4 NOT NULL,
	`cx` integer DEFAULT 140 NOT NULL,
	`cy` integer DEFAULT 110 NOT NULL,
	`status` text DEFAULT 'available' NOT NULL,
	`active_order_id` text,
	`merged_into_table_id` text,
	`assigned_server_id` text,
	`guests` integer,
	`seated_at` integer,
	`qr_token` text NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`branch_id`) REFERENCES `branches`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`area_id`) REFERENCES `floor_areas`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`assigned_server_id`) REFERENCES `staff_members`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `dining_tables_qr_token_unique` ON `dining_tables` (`qr_token`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_dining_tables_branch_no` ON `dining_tables` (`branch_id`,`table_no`);--> statement-breakpoint
CREATE TABLE `floor_areas` (
	`id` text PRIMARY KEY NOT NULL,
	`branch_id` text NOT NULL,
	`name` text NOT NULL,
	`prefix` text DEFAULT 'T' NOT NULL,
	`decor_json` text DEFAULT '[]' NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`branch_id`) REFERENCES `branches`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `reservations` (
	`id` text PRIMARY KEY NOT NULL,
	`branch_id` text NOT NULL,
	`table_id` text,
	`customer_name` text NOT NULL,
	`phone` text DEFAULT '' NOT NULL,
	`guests` integer DEFAULT 2 NOT NULL,
	`starts_at` integer NOT NULL,
	`ends_at` integer NOT NULL,
	`status` text DEFAULT 'booked' NOT NULL,
	`source` text DEFAULT 'Phone' NOT NULL,
	`occasion` text,
	`note` text DEFAULT '' NOT NULL,
	`deposit_amount` integer DEFAULT 0 NOT NULL,
	`deposit_paid` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`branch_id`) REFERENCES `branches`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`table_id`) REFERENCES `dining_tables`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `idx_reservations_branch_starts_status` ON `reservations` (`branch_id`,`starts_at`,`status`);--> statement-breakpoint
CREATE TABLE `kitchen_tickets` (
	`id` text PRIMARY KEY NOT NULL,
	`branch_id` text NOT NULL,
	`order_id` text NOT NULL,
	`ticket_no` text NOT NULL,
	`kind` text DEFAULT 'kot' NOT NULL,
	`station` text NOT NULL,
	`source_label` text NOT NULL,
	`service_type` text NOT NULL,
	`round_no` integer DEFAULT 1 NOT NULL,
	`status` text DEFAULT 'new' NOT NULL,
	`items_json` text DEFAULT '[]' NOT NULL,
	`started_at` integer NOT NULL,
	`ready_at` integer,
	`served_at` integer,
	FOREIGN KEY (`branch_id`) REFERENCES `branches`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_kitchen_tickets_branch_status_station` ON `kitchen_tickets` (`branch_id`,`status`,`station`);--> statement-breakpoint
CREATE TABLE `order_lines` (
	`id` text PRIMARY KEY NOT NULL,
	`order_id` text NOT NULL,
	`menu_item_id` text,
	`variant_id` text,
	`name` text NOT NULL,
	`detail` text DEFAULT '' NOT NULL,
	`add_ons_json` text DEFAULT '[]' NOT NULL,
	`station` text DEFAULT 'Kitchen' NOT NULL,
	`unit_price` integer NOT NULL,
	`unit_cost` integer DEFAULT 0 NOT NULL,
	`qty` integer NOT NULL,
	`sent_qty` integer DEFAULT 0 NOT NULL,
	`voided_qty` integer DEFAULT 0 NOT NULL,
	`round_no` integer DEFAULT 1 NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	`void_reason` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`menu_item_id`) REFERENCES `menu_items`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `idx_order_lines_order` ON `order_lines` (`order_id`);--> statement-breakpoint
CREATE TABLE `orders` (
	`id` text PRIMARY KEY NOT NULL,
	`branch_id` text NOT NULL,
	`shift_id` text,
	`bill_no` integer NOT NULL,
	`service_type` text NOT NULL,
	`pay_when` text DEFAULT 'after' NOT NULL,
	`status` text DEFAULT 'open' NOT NULL,
	`table_id` text,
	`table_no` text,
	`customer_id` text,
	`customer_name` text DEFAULT '' NOT NULL,
	`guests` integer DEFAULT 1 NOT NULL,
	`delivery_phone` text DEFAULT '' NOT NULL,
	`delivery_address` text DEFAULT '' NOT NULL,
	`server_id` text,
	`cashier_id` text,
	`promo_code` text,
	`subtotal` integer DEFAULT 0 NOT NULL,
	`discount_pct` real DEFAULT 0 NOT NULL,
	`discount_amount` integer DEFAULT 0 NOT NULL,
	`service_charge` integer DEFAULT 0 NOT NULL,
	`packaging_fee` integer DEFAULT 0 NOT NULL,
	`delivery_fee` integer DEFAULT 0 NOT NULL,
	`tax_bps` integer DEFAULT 0 NOT NULL,
	`tax_amount` integer DEFAULT 0 NOT NULL,
	`round_off` integer DEFAULT 0 NOT NULL,
	`total` integer DEFAULT 0 NOT NULL,
	`tip_amount` integer DEFAULT 0 NOT NULL,
	`prepaid` integer DEFAULT 0 NOT NULL,
	`void_reason` text,
	`voided_by_id` text,
	`business_date` text NOT NULL,
	`opened_at` integer NOT NULL,
	`closed_at` integer,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`branch_id`) REFERENCES `branches`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`table_id`) REFERENCES `dining_tables`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`server_id`) REFERENCES `staff_members`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`cashier_id`) REFERENCES `staff_members`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`voided_by_id`) REFERENCES `staff_members`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `idx_orders_branch_status` ON `orders` (`branch_id`,`status`);--> statement-breakpoint
CREATE INDEX `idx_orders_branch_bdate` ON `orders` (`branch_id`,`business_date`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_orders_branch_bill_no` ON `orders` (`branch_id`,`bill_no`);