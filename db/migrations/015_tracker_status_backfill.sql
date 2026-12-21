ALTER TABLE ad_group_tracker_campaigns ADD COLUMN IF NOT EXISTS status_added_at TIMESTAMPTZ;
ALTER TABLE ad_group_tracker_campaigns ADD COLUMN IF NOT EXISTS status_ad_group_name TEXT;
ALTER TABLE ad_group_tracker_campaigns ADD COLUMN IF NOT EXISTS status_evidence_id TEXT;
ALTER TABLE ad_group_tracker_campaigns ADD COLUMN IF NOT EXISTS status_backfilled_at TIMESTAMPTZ;
