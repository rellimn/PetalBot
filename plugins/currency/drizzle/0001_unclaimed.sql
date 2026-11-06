CREATE TABLE `currency_unclaimed` (
	`currency_id` text NOT NULL,
	`platform` text NOT NULL,
	`login` text NOT NULL,
	`display_name` text,
	`amount` integer NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`currency_id`, `platform`, `login`)
);
--> statement-breakpoint
CREATE INDEX `currency_unclaimed_login` ON `currency_unclaimed` (`platform`,`login`);