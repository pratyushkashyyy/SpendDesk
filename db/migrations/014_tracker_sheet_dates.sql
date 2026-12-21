ALTER TABLE ad_group_tracker_campaigns ADD COLUMN IF NOT EXISTS reported_added_date DATE;
ALTER TABLE ad_group_tracker_campaigns ADD COLUMN IF NOT EXISTS reported_source_url TEXT;
ALTER TABLE ad_group_tracker_campaigns ADD COLUMN IF NOT EXISTS reported_imported_at TIMESTAMPTZ;
CREATE TABLE IF NOT EXISTS ad_group_tracker_sheet_imports (
  source_url TEXT NOT NULL,
  source_sha256 TEXT NOT NULL,
  source_csv TEXT NOT NULL,
  match_report JSONB NOT NULL,
  imported_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY(source_url,source_sha256)
);
