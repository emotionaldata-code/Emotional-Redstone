CREATE TABLE `programs` (
	`id` text PRIMARY KEY NOT NULL,
	`owner` integer NOT NULL,
	`name` text NOT NULL,
	`language` text NOT NULL,
	`source` text NOT NULL,
	`input` text NOT NULL,
	`text` integer NOT NULL,
	`version` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`owner`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `programs_owner` ON `programs` (`owner`);