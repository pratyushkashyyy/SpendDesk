ALTER TABLE ad_group_tracker_accounts ADD COLUMN IF NOT EXISTS pause_reason TEXT CHECK (pause_reason IN ('background','exhausted','cooldown'));
ALTER TABLE ad_group_tracker_accounts ADD COLUMN IF NOT EXISTS resume_at TIMESTAMPTZ;
-- Migrate previously misclassified scheduling pauses without touching verified dates.
UPDATE ad_group_tracker_accounts SET pause_reason=CASE
 WHEN last_error LIKE 'Google API background sync paused%' THEN 'background'
 WHEN last_error LIKE 'Google API daily quota is exhausted%' THEN 'exhausted'
 WHEN last_error LIKE 'Google API requests are cooling down%' THEN 'cooldown' END,
 last_error=NULL
WHERE last_error LIKE 'Google API background sync paused%'
 OR last_error LIKE 'Google API daily quota is exhausted%'
 OR last_error LIKE 'Google API requests are cooling down%';
