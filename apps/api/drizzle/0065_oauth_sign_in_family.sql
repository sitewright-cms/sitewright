-- Which sign-in a token belongs to, so that a reused refresh token ends that sign-in alone and not every agent the same
-- user has on the project. Existing rows stay NULL: their sign-in ends as before, within the session length.
ALTER TABLE `oauth_refresh_tokens` ADD `family_id` text;--> statement-breakpoint
ALTER TABLE `api_keys` ADD `family_id` text;
