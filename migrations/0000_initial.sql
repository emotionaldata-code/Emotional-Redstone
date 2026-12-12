CREATE TABLE `chips` (
	`id` integer PRIMARY KEY NOT NULL,
	`owner` integer NOT NULL,
	`key` text NOT NULL,
	`name` text NOT NULL,
	`inputs` integer NOT NULL,
	`outputs` integer NOT NULL,
	`layout` text NOT NULL,
	`published` integer DEFAULT false NOT NULL,
	`source` integer,
	FOREIGN KEY (`owner`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `chips_owner_key_unique` ON `chips` (`owner`,`key`);--> statement-breakpoint
CREATE UNIQUE INDEX `chips_owner_source_unique` ON `chips` (`owner`,`source`);--> statement-breakpoint
CREATE TABLE `sessions` (
	`tokenHash` text PRIMARY KEY NOT NULL,
	`owner` integer NOT NULL,
	`expires` integer NOT NULL,
	FOREIGN KEY (`owner`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `sessions_expiry` ON `sessions` (`expires`);--> statement-breakpoint
CREATE TABLE `users` (
	`id` integer PRIMARY KEY NOT NULL,
	`username` text NOT NULL,
	`password` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_username_unique` ON `users` (`username`);--> statement-breakpoint
CREATE TABLE `worlds` (
	`id` text PRIMARY KEY NOT NULL,
	`owner` integer NOT NULL,
	`name` text NOT NULL,
	`saved` text,
	FOREIGN KEY (`owner`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `worlds_owner` ON `worlds` (`owner`);