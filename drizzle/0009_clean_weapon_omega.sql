CREATE TABLE `attendance_punches` (
	`id` text PRIMARY KEY NOT NULL,
	`branch_id` text NOT NULL,
	`member_id` text NOT NULL,
	`business_date` text NOT NULL,
	`scheduled_start` integer,
	`scheduled_end` integer,
	`clock_in` integer,
	`clock_out` integer,
	`break_started_at` integer,
	`break_mins` integer DEFAULT 0 NOT NULL,
	`status` text DEFAULT 'scheduled' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`branch_id`) REFERENCES `branches`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`member_id`) REFERENCES `staff_members`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_attendance_branch_date` ON `attendance_punches` (`branch_id`,`business_date`);--> statement-breakpoint
CREATE INDEX `idx_attendance_member_date` ON `attendance_punches` (`member_id`,`business_date`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_attendance_member_business_date` ON `attendance_punches` (`branch_id`,`member_id`,`business_date`);