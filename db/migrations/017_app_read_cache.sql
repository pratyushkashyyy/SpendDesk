CREATE TABLE IF NOT EXISTS app_read_cache_state (
  singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK(singleton),
  revision BIGINT NOT NULL DEFAULT 0
);
INSERT INTO app_read_cache_state(singleton) VALUES(TRUE) ON CONFLICT DO NOTHING;
-- Queue once per transaction. Update the shared version only at commit, after
-- source row locks are acquired, so cache invalidation does not serialize all
-- application writes or publish a new cache key before its data is committed.
CREATE TABLE IF NOT EXISTS app_read_cache_invalidations(transaction_id BIGINT PRIMARY KEY);
CREATE OR REPLACE FUNCTION bump_app_read_cache_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO app_read_cache_invalidations(transaction_id) VALUES(txid_current()) ON CONFLICT DO NOTHING;
  RETURN NULL;
END;
$$;
CREATE OR REPLACE FUNCTION commit_app_read_cache_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE app_read_cache_state SET revision=revision+1 WHERE singleton=TRUE;
  DELETE FROM app_read_cache_invalidations WHERE transaction_id=NEW.transaction_id;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS app_read_cache_commit ON app_read_cache_invalidations;
CREATE CONSTRAINT TRIGGER app_read_cache_commit AFTER INSERT ON app_read_cache_invalidations DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION commit_app_read_cache_revision();
DO $$
DECLARE table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'stores','google_connections','settings','reports','report_ranges',
    'report_observations','budget_states','google_budget_events','budget_observed_changes',
    'store_product_snapshots','product_campaign_links','export_jobs'
  ] LOOP
    IF to_regclass(table_name) IS NOT NULL THEN
      EXECUTE format('DROP TRIGGER IF EXISTS app_read_cache_changed ON %I',table_name);
      EXECUTE format('CREATE TRIGGER app_read_cache_changed AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION bump_app_read_cache_revision()',table_name);
    END IF;
  END LOOP;
END;
$$;
