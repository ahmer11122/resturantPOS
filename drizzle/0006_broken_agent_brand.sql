CREATE TABLE `purchase_orders` (
	`id` text PRIMARY KEY NOT NULL,
	`branch_id` text NOT NULL,
	`po_no` text NOT NULL,
	`supplier_id` text NOT NULL,
	`status` text DEFAULT 'ordered' NOT NULL,
	`lines_json` text DEFAULT '[]' NOT NULL,
	`total_amount` integer DEFAULT 0 NOT NULL,
	`paid_at` integer,
	`created_at` integer NOT NULL,
	`received_at` integer,
	FOREIGN KEY (`branch_id`) REFERENCES `branches`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`supplier_id`) REFERENCES `suppliers`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_purchase_orders_branch_po_no` ON `purchase_orders` (`branch_id`,`po_no`);--> statement-breakpoint
CREATE INDEX `idx_purchase_orders_branch_status` ON `purchase_orders` (`branch_id`,`status`);--> statement-breakpoint
CREATE TABLE `stock_items` (
	`id` text PRIMARY KEY NOT NULL,
	`branch_id` text NOT NULL,
	`sku` text NOT NULL,
	`name` text NOT NULL,
	`category` text DEFAULT '' NOT NULL,
	`unit` text DEFAULT 'kg' NOT NULL,
	`base_scale` integer DEFAULT 1000 NOT NULL,
	`location` text DEFAULT 'Dry store' NOT NULL,
	`supplier_id` text,
	`unit_cost` integer DEFAULT 0 NOT NULL,
	`on_hand_base` integer DEFAULT 0 NOT NULL,
	`par_level_base` integer DEFAULT 0 NOT NULL,
	`min_level_base` integer DEFAULT 0 NOT NULL,
	`max_level_base` integer DEFAULT 0 NOT NULL,
	`reorder_qty_base` integer DEFAULT 0 NOT NULL,
	`shelf_days` integer DEFAULT 0 NOT NULL,
	`perishable` integer DEFAULT 0 NOT NULL,
	`track` integer DEFAULT 1 NOT NULL,
	`expires_at` integer,
	`last_counted_at` integer,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`branch_id`) REFERENCES `branches`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`supplier_id`) REFERENCES `suppliers`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_stock_items_branch_sku` ON `stock_items` (`branch_id`,`sku`);--> statement-breakpoint
CREATE INDEX `idx_stock_items_branch` ON `stock_items` (`branch_id`);--> statement-breakpoint
CREATE TABLE `stock_movements` (
	`id` text PRIMARY KEY NOT NULL,
	`branch_id` text NOT NULL,
	`stock_item_id` text NOT NULL,
	`kind` text NOT NULL,
	`qty_delta_base` integer NOT NULL,
	`unit_cost` integer DEFAULT 0 NOT NULL,
	`ref_type` text,
	`ref_id` text,
	`reason` text DEFAULT '' NOT NULL,
	`actor_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`branch_id`) REFERENCES `branches`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`stock_item_id`) REFERENCES `stock_items`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`actor_id`) REFERENCES `staff_members`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `idx_stock_movements_item_created` ON `stock_movements` (`stock_item_id`,`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_stock_move_ref` ON `stock_movements` (`stock_item_id`,`kind`,`ref_type`,`ref_id`) WHERE "stock_movements"."ref_id" IS NOT NULL;--> statement-breakpoint
CREATE TABLE `suppliers` (
	`id` text PRIMARY KEY NOT NULL,
	`branch_id` text NOT NULL,
	`name` text NOT NULL,
	`phone` text DEFAULT '' NOT NULL,
	`delivery_every_days` integer DEFAULT 2 NOT NULL,
	`credit_terms_days` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`branch_id`) REFERENCES `branches`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_suppliers_branch` ON `suppliers` (`branch_id`);