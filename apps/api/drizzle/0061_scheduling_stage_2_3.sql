CREATE TABLE `schedule_moments` (
	`project_id` text NOT NULL,
	`at` integer NOT NULL,
	`action` text NOT NULL,
	`source_kind` text NOT NULL,
	`source_scope` text DEFAULT '' NOT NULL,
	`source_id` text NOT NULL,
	`label` text NOT NULL,
	PRIMARY KEY(`project_id`, `source_kind`, `source_scope`, `source_id`, `action`, `at`),
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `schedule_moments_at` ON `schedule_moments` (`at`);--> statement-breakpoint
ALTER TABLE `schedule_runs` ADD `notify_state` text;--> statement-breakpoint
ALTER TABLE `schedule_runs` ADD `notify_attempts` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `schedule_runs` ADD `notify_next_at` integer;--> statement-breakpoint
CREATE INDEX `schedule_runs_notify` ON `schedule_runs` (`notify_state`,`notify_next_at`);--> statement-breakpoint
CREATE INDEX `content_daily_rebuild_idx` ON `content` (`project_id`) WHERE "content"."kind" = 'settings' AND json_extract("content"."data", '$.website.dailyRebuild') IS NOT NULL;