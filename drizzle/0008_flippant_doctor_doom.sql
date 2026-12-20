CREATE TABLE `expense_payments` (
	`id` text PRIMARY KEY NOT NULL,
	`branch_id` text NOT NULL,
	`expense_id` text NOT NULL,
	`amount` integer NOT NULL,
	`pay_method` text NOT NULL,
	`cash_drawer_move_id` text,
	`actor_id` text NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`branch_id`) REFERENCES `branches`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`expense_id`) REFERENCES `expenses`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`cash_drawer_move_id`) REFERENCES `cash_drawer_moves`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`actor_id`) REFERENCES `staff_members`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE INDEX `idx_expense_payments_expense` ON `expense_payments` (`expense_id`,`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_expense_payments_drawer_move` ON `expense_payments` (`cash_drawer_move_id`) WHERE "expense_payments"."cash_drawer_move_id" IS NOT NULL;--> statement-breakpoint
CREATE TABLE `expenses` (
	`id` text PRIMARY KEY NOT NULL,
	`branch_id` text NOT NULL,
	`title` text NOT NULL,
	`vendor` text DEFAULT 'Not given' NOT NULL,
	`category` text NOT NULL,
	`pay_method` text DEFAULT 'drawer' NOT NULL,
	`amount` integer NOT NULL,
	`paid_amount` integer DEFAULT 0 NOT NULL,
	`due_by` integer,
	`is_recurring` integer DEFAULT 0 NOT NULL,
	`recurring_key` text,
	`has_receipt` integer DEFAULT 0 NOT NULL,
	`receipt_url` text DEFAULT '' NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	`status` text DEFAULT 'approved' NOT NULL,
	`submitted_by_id` text,
	`submitted_by_name` text DEFAULT '' NOT NULL,
	`decided_by_id` text,
	`decided_at` integer,
	`business_date` text NOT NULL,
	`spent_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`branch_id`) REFERENCES `branches`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`submitted_by_id`) REFERENCES `staff_members`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`decided_by_id`) REFERENCES `staff_members`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `idx_expenses_branch_status_spent` ON `expenses` (`branch_id`,`status`,`spent_at`);--> statement-breakpoint
CREATE INDEX `idx_expenses_branch_bdate` ON `expenses` (`branch_id`,`business_date`);--> statement-breakpoint
CREATE INDEX `idx_expenses_branch_recurring` ON `expenses` (`branch_id`,`recurring_key`);