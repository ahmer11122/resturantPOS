CREATE INDEX `idx_approval_used_expires` ON `approval_tokens` (`used_at`,`expires_at`);--> statement-breakpoint
CREATE INDEX `idx_audit_branch_kind_created` ON `audit_logs` (`branch_id`,`kind`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_dish_recipes_stock_sku` ON `dish_recipes` (`stock_sku`);--> statement-breakpoint
CREATE INDEX `idx_cash_drawer_moves_branch_kind_created` ON `cash_drawer_moves` (`branch_id`,`kind`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_order_lines_menu_item` ON `order_lines` (`menu_item_id`);--> statement-breakpoint
CREATE INDEX `idx_order_refunds_branch_created` ON `order_refunds` (`branch_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_orders_branch_shift` ON `orders` (`branch_id`,`shift_id`);--> statement-breakpoint
CREATE INDEX `idx_orders_branch_closed_at` ON `orders` (`branch_id`,`closed_at`);--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS `trg_orders_shift_fk_insert`
BEFORE INSERT ON `orders`
WHEN NEW.`shift_id` IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM `shifts`
    WHERE `id` = NEW.`shift_id` AND `branch_id` = NEW.`branch_id`
  )
BEGIN
  SELECT RAISE(ABORT, 'orders.shift_id must reference an existing shift in the same branch');
END;--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS `trg_orders_shift_fk_update`
BEFORE UPDATE OF `shift_id`, `branch_id` ON `orders`
WHEN NEW.`shift_id` IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM `shifts`
    WHERE `id` = NEW.`shift_id` AND `branch_id` = NEW.`branch_id`
  )
BEGIN
  SELECT RAISE(ABORT, 'orders.shift_id must reference an existing shift in the same branch');
END;--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS `trg_shifts_prevent_delete_with_orders`
BEFORE DELETE ON `shifts`
WHEN EXISTS (
  SELECT 1 FROM `orders` WHERE `shift_id` = OLD.`id`
)
BEGIN
  SELECT RAISE(ABORT, 'cannot delete shift with linked orders');
END;--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS `trg_orders_non_negative_insert`
BEFORE INSERT ON `orders`
WHEN NEW.`subtotal` < 0
  OR NEW.`discount_amount` < 0
  OR NEW.`tax_amount` < 0
  OR NEW.`total` < 0
  OR NEW.`discount_pct` < 0
  OR NEW.`discount_pct` > 100
BEGIN
  SELECT RAISE(ABORT, 'orders amounts must be non-negative and discount_pct within 0..100');
END;--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS `trg_orders_non_negative_update`
BEFORE UPDATE OF `subtotal`, `discount_amount`, `tax_amount`, `total`, `discount_pct` ON `orders`
WHEN NEW.`subtotal` < 0
  OR NEW.`discount_amount` < 0
  OR NEW.`tax_amount` < 0
  OR NEW.`total` < 0
  OR NEW.`discount_pct` < 0
  OR NEW.`discount_pct` > 100
BEGIN
  SELECT RAISE(ABORT, 'orders amounts must be non-negative and discount_pct within 0..100');
END;--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS `trg_order_lines_non_negative_insert`
BEFORE INSERT ON `order_lines`
WHEN NEW.`qty` < 0
  OR NEW.`voided_qty` < 0
  OR NEW.`sent_qty` < 0
  OR NEW.`unit_price` < 0
BEGIN
  SELECT RAISE(ABORT, 'order_lines quantities and unit_price must be non-negative');
END;--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS `trg_order_lines_non_negative_update`
BEFORE UPDATE OF `qty`, `voided_qty`, `sent_qty`, `unit_price` ON `order_lines`
WHEN NEW.`qty` < 0
  OR NEW.`voided_qty` < 0
  OR NEW.`sent_qty` < 0
  OR NEW.`unit_price` < 0
BEGIN
  SELECT RAISE(ABORT, 'order_lines quantities and unit_price must be non-negative');
END;--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS `trg_order_payments_positive_insert`
BEFORE INSERT ON `order_payments`
WHEN NEW.`amount` <= 0
BEGIN
  SELECT RAISE(ABORT, 'order_payments.amount must be positive');
END;--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS `trg_order_payments_positive_update`
BEFORE UPDATE OF `amount` ON `order_payments`
WHEN NEW.`amount` <= 0
BEGIN
  SELECT RAISE(ABORT, 'order_payments.amount must be positive');
END;--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS `trg_order_refunds_positive_insert`
BEFORE INSERT ON `order_refunds`
WHEN NEW.`amount` <= 0
BEGIN
  SELECT RAISE(ABORT, 'order_refunds.amount must be positive');
END;--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS `trg_order_refunds_positive_update`
BEFORE UPDATE OF `amount` ON `order_refunds`
WHEN NEW.`amount` <= 0
BEGIN
  SELECT RAISE(ABORT, 'order_refunds.amount must be positive');
END;