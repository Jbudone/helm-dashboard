CREATE TABLE `security_reports` (
	`user_id` text PRIMARY KEY NOT NULL,
	`payload` text NOT NULL,
	`generated_at` integer NOT NULL,
	`received_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
