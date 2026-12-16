-- Since 2026-12-16 Google shows results past the third page only to people signed in, so a check reads 30 at most: the
-- depths 50 and 100 are no longer offered. Finished checks keep the depth they read.
UPDATE `rank_projects` SET `depth` = 30 WHERE `depth` > 30;--> statement-breakpoint
-- A check waiting to read on that has read three pages or more has nothing left to read: it is done with what it read
-- (else it would wait, idle, until its day ends).
UPDATE `rank_checks` SET `status` = 'done', `error` = NULL, `retry_at` = NULL
WHERE `depth` > 30 AND `pages_read` >= 3 AND (`status` = 'next' OR (`status` = 'retry' AND `confirming` = 0));--> statement-breakpoint
-- The other checks under way stop at page 3 too.
UPDATE `rank_checks` SET `depth` = 30 WHERE `depth` > 30 AND `status` IN ('posting', 'queued', 'next', 'retry');
