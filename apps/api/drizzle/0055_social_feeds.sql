CREATE TABLE `social_charges` (
	`id` text PRIMARY KEY NOT NULL,
	`feed_id` text NOT NULL,
	`project_id` text NOT NULL,
	`provider` text NOT NULL,
	`month` text NOT NULL,
	`cost_micros` integer NOT NULL,
	`settled` integer NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `social_charges_month` ON `social_charges` (`month`);--> statement-breakpoint
CREATE INDEX `social_charges_feed` ON `social_charges` (`feed_id`);--> statement-breakpoint
CREATE TABLE `social_feed_posts` (
	`feed_id` text NOT NULL,
	`post_id` text NOT NULL,
	`entry_id` text NOT NULL,
	`posted_at` integer NOT NULL,
	`media_ids` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`feed_id`, `post_id`)
);
--> statement-breakpoint
CREATE INDEX `social_feed_posts_feed_posted` ON `social_feed_posts` (`feed_id`,`posted_at`);--> statement-breakpoint
CREATE TABLE `social_feeds` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`channel` text NOT NULL,
	`source_url` text NOT NULL,
	`provider` text,
	`enabled` integer NOT NULL,
	`config` text NOT NULL,
	`source_name` text,
	`last_fetch_at` integer,
	`last_success_at` integer,
	`last_error` text,
	`last_error_at` integer,
	`newest_post_at` integer,
	`last_slot_at` integer,
	`job_provider` text,
	`job_ref` text,
	`job_kind` text,
	`job_since` integer,
	`job_started_at` integer,
	`job_charge_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `social_feeds_project_channel` ON `social_feeds` (`project_id`,`channel`);--> statement-breakpoint
CREATE INDEX `social_feeds_job` ON `social_feeds` (`job_ref`);--> statement-breakpoint
CREATE TABLE `social_feeds_config` (
	`id` text PRIMARY KEY NOT NULL,
	`monthly_budget_micros` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE `rank_provider_credentials` ADD `purposes` text DEFAULT '["rank"]' NOT NULL;