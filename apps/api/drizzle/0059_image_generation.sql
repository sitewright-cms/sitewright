CREATE TABLE `image_gen_config` (
	`id` text PRIMARY KEY NOT NULL,
	`cloudflare_account_id` text,
	`secret` text,
	`openrouter_enabled` integer DEFAULT false NOT NULL,
	`openrouter_use_assistant_key` integer DEFAULT false NOT NULL,
	`routes` text DEFAULT '{}' NOT NULL,
	`allowed` text DEFAULT '[]' NOT NULL,
	`draft_daily_limit` integer NOT NULL,
	`final_daily_limit` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `image_gen_projects` (
	`project_id` text PRIMARY KEY NOT NULL,
	`enabled` integer NOT NULL,
	`changed_by` text NOT NULL,
	`changed_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `image_generations` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`user_id` text NOT NULL,
	`actor` text NOT NULL,
	`day` text NOT NULL,
	`quality` text NOT NULL,
	`provider` text NOT NULL,
	`model` text NOT NULL,
	`status` text NOT NULL,
	`asset_id` text,
	`cost_micros` integer,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `image_generations_project_day` ON `image_generations` (`project_id`,`day`);