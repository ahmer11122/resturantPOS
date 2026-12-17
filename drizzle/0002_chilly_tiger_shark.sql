CREATE TABLE `dish_recipes` (
	`id` text PRIMARY KEY NOT NULL,
	`menu_item_id` text NOT NULL,
	`variant_id` text,
	`stock_sku` text NOT NULL,
	`qty_base_per_unit` integer NOT NULL,
	FOREIGN KEY (`menu_item_id`) REFERENCES `menu_items`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_dish_recipes_item` ON `dish_recipes` (`menu_item_id`);--> statement-breakpoint
CREATE TABLE `food_types` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`photo_url` text DEFAULT '' NOT NULL,
	`sizes_json` text DEFAULT '[]' NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `menu_items` (
	`id` text PRIMARY KEY NOT NULL,
	`section_id` text NOT NULL,
	`name` text NOT NULL,
	`emoji` text DEFAULT '🍛' NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`image_url` text DEFAULT '' NOT NULL,
	`base_price` integer NOT NULL,
	`cost_price` integer DEFAULT 0 NOT NULL,
	`station` text DEFAULT 'Kitchen' NOT NULL,
	`popular` integer DEFAULT 0 NOT NULL,
	`sold_out` integer DEFAULT 0 NOT NULL,
	`is_deal` integer DEFAULT 0 NOT NULL,
	`variants_json` text DEFAULT '[]' NOT NULL,
	`modifiers_json` text DEFAULT '[]' NOT NULL,
	`deal_parts_json` text DEFAULT '[]' NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`section_id`) REFERENCES `menu_sections`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE INDEX `idx_menu_items_section_sold` ON `menu_items` (`section_id`,`sold_out`);--> statement-breakpoint
CREATE TABLE `menu_sections` (
	`id` text PRIMARY KEY NOT NULL,
	`label` text NOT NULL,
	`emoji` text DEFAULT '🍽️' NOT NULL,
	`photo_url` text DEFAULT '' NOT NULL,
	`tint` text DEFAULT '' NOT NULL,
	`food_type` text DEFAULT 'desi' NOT NULL,
	`default_station` text DEFAULT 'Kitchen' NOT NULL,
	`add_ons_json` text DEFAULT '[]' NOT NULL,
	`cost_ratio` real DEFAULT 0.35 NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`is_custom` integer DEFAULT 0 NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer
);
