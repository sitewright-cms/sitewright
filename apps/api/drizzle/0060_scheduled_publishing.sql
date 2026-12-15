CREATE TABLE `schedule_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`state` text NOT NULL,
	`items` text NOT NULL,
	`targets` text NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`next_at` integer NOT NULL,
	`last_error` text,
	`created_at` integer NOT NULL,
	`finished_at` integer,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `schedule_runs_due` ON `schedule_runs` (`state`,`next_at`);--> statement-breakpoint
CREATE INDEX `schedule_runs_project` ON `schedule_runs` (`project_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `content_scheduled_idx` ON `content` (`project_id`) WHERE json_extract("content"."data", '$.publishAt') IS NOT NULL OR json_extract("content"."data", '$.unpublishAt') IS NOT NULL;