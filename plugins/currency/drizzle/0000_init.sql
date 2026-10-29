CREATE TABLE `currency_balances` (
	`currency_id` text NOT NULL,
	`platform` text NOT NULL,
	`user_id` text NOT NULL,
	`login` text NOT NULL,
	`display_name` text NOT NULL,
	`connection` text NOT NULL,
	`amount` integer NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`currency_id`, `platform`, `user_id`)
);
--> statement-breakpoint
CREATE INDEX `currency_balances_top` ON `currency_balances` (`currency_id`,`amount`);--> statement-breakpoint
CREATE INDEX `currency_balances_viewer` ON `currency_balances` (`platform`,`user_id`);--> statement-breakpoint
CREATE TABLE `currency_currencies` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`name_key` text NOT NULL,
	`singular` text NOT NULL,
	`plural` text NOT NULL,
	`group` text,
	`gifts` integer NOT NULL,
	`mods_adjust` integer NOT NULL,
	`earning` text NOT NULL,
	`archived_at` integer,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `currency_currencies_name_key_unique` ON `currency_currencies` (`name_key`);--> statement-breakpoint
CREATE TABLE `currency_history` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`currency_id` text NOT NULL,
	`platform` text NOT NULL,
	`user_id` text NOT NULL,
	`delta` integer NOT NULL,
	`after` integer NOT NULL,
	`kind` text NOT NULL,
	`actor` text NOT NULL,
	`reason` text,
	`show_id` text,
	`kept` integer NOT NULL,
	`at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `currency_history_viewer` ON `currency_history` (`currency_id`,`platform`,`user_id`,`id`);--> statement-breakpoint
CREATE INDEX `currency_history_expiry` ON `currency_history` (`kept`,`at`);--> statement-breakpoint
CREATE UNIQUE INDEX `currency_history_watching` ON `currency_history` (`currency_id`,`platform`,`user_id`,`show_id`) WHERE "currency_history"."kind" = 'watching';