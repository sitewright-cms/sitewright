CREATE TABLE `data_feed_snapshots` (
	`feed_id` text PRIMARY KEY NOT NULL,
	`data` text NOT NULL,
	`bytes` integer NOT NULL,
	`fetched_at` integer NOT NULL
);
