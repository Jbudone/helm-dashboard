CREATE TABLE `komodo_connections` (
	`user_id` text PRIMARY KEY NOT NULL,
	`url` text NOT NULL,
	`api_key` text NOT NULL,
	`api_secret` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
