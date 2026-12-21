ALTER TABLE ad_group_tracker_campaigns
  ADD COLUMN IF NOT EXISTS campaign_status TEXT NOT NULL DEFAULT 'UNKNOWN';
