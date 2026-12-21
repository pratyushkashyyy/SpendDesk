CREATE TABLE IF NOT EXISTS ad_group_tracker_accounts (
  customer_id TEXT PRIMARY KEY,
  store_id UUID NOT NULL UNIQUE REFERENCES stores(id) ON DELETE CASCADE,
  account_name TEXT NOT NULL DEFAULT '',
  last_success_at TIMESTAMPTZ,
  last_error TEXT,
  next_sync_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS ad_group_tracker_campaigns (
  customer_id TEXT NOT NULL REFERENCES ad_group_tracker_accounts(customer_id) ON DELETE CASCADE,
  campaign_id TEXT NOT NULL,
  campaign_name TEXT NOT NULL,
  present BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ,
  ad_group_name TEXT,
  event_id TEXT,
  PRIMARY KEY(customer_id,campaign_id),
  CHECK ((created_at IS NULL AND ad_group_name IS NULL AND event_id IS NULL) OR
         (created_at IS NOT NULL AND ad_group_name IS NOT NULL AND event_id IS NOT NULL))
);
