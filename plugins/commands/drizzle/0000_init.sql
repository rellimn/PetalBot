CREATE TABLE `commands_commands` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer NOT NULL,
	`data` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `commands_overrides` (
	`key` text PRIMARY KEY NOT NULL,
	`data` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `commands_uses` (
	`entry` text NOT NULL,
	`show` text NOT NULL,
	`scope` text NOT NULL,
	`viewer` text NOT NULL,
	`count` integer NOT NULL,
	PRIMARY KEY(`entry`, `show`, `scope`, `viewer`)
);
