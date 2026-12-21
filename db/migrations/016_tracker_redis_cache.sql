CREATE TABLE IF NOT EXISTS ad_group_tracker_cache_state (
  singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
  revision BIGINT NOT NULL DEFAULT 0
);
INSERT INTO ad_group_tracker_cache_state(singleton) VALUES(TRUE) ON CONFLICT DO NOTHING;
CREATE OR REPLACE FUNCTION bump_tracker_cache_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE ad_group_tracker_cache_state SET revision=revision+1 WHERE singleton=TRUE;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS tracker_cache_changed ON ad_group_tracker_campaigns;
CREATE TRIGGER tracker_cache_changed AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON ad_group_tracker_campaigns FOR EACH STATEMENT EXECUTE FUNCTION bump_tracker_cache_revision();
DROP TRIGGER IF EXISTS tracker_cache_changed ON ad_group_tracker_accounts;
CREATE TRIGGER tracker_cache_changed AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON ad_group_tracker_accounts FOR EACH STATEMENT EXECUTE FUNCTION bump_tracker_cache_revision();
DROP TRIGGER IF EXISTS tracker_cache_changed ON stores;
CREATE TRIGGER tracker_cache_changed AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON stores FOR EACH STATEMENT EXECUTE FUNCTION bump_tracker_cache_revision();
DROP TRIGGER IF EXISTS tracker_cache_changed ON google_connections;
CREATE TRIGGER tracker_cache_changed AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON google_connections FOR EACH STATEMENT EXECUTE FUNCTION bump_tracker_cache_revision();
