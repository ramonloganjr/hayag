-- Originals and history cannot be changed or removed, even by the application itself.
CREATE OR REPLACE FUNCTION hayag_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'restrict_violation';
END $$;
--> statement-breakpoint
CREATE TRIGGER document_versions_append_only BEFORE UPDATE OR DELETE ON document_versions
  FOR EACH ROW EXECUTE FUNCTION hayag_append_only();
--> statement-breakpoint
CREATE TRIGGER record_versions_append_only BEFORE UPDATE OR DELETE ON record_versions
  FOR EACH ROW EXECUTE FUNCTION hayag_append_only();
--> statement-breakpoint
CREATE TRIGGER review_decisions_append_only BEFORE UPDATE OR DELETE ON review_decisions
  FOR EACH ROW EXECUTE FUNCTION hayag_append_only();
--> statement-breakpoint
CREATE TRIGGER audit_log_append_only BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION hayag_append_only();
--> statement-breakpoint
-- The received file behind a dataset version is fixed. Only processing results may change.
CREATE OR REPLACE FUNCTION hayag_dataset_version_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.sha256, NEW.byte_size, NEW.storage_key, NEW.retrieved_from, NEW.retrieved_at, NEW.dataset_id, NEW.version)
     IS DISTINCT FROM
     (OLD.sha256, OLD.byte_size, OLD.storage_key, OLD.retrieved_from, OLD.retrieved_at, OLD.dataset_id, OLD.version) THEN
    RAISE EXCEPTION 'dataset_versions: the received file cannot be changed'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER dataset_versions_guard BEFORE UPDATE ON dataset_versions
  FOR EACH ROW EXECUTE FUNCTION hayag_dataset_version_guard();
--> statement-breakpoint
-- Each audit row carries a hash of itself and of the row before it.
CREATE OR REPLACE FUNCTION hayag_audit_payload(r audit_log) RETURNS text
  LANGUAGE sql STABLE AS $$
  SELECT concat_ws('|', r.id, extract(epoch FROM r.at)::text, r.actor_id, r.actor_label, r.action,
                   r.target_type, r.target_id, r.detail::text, coalesce(r.prev_hash, 'genesis'))
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION hayag_audit_chain() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(724411);
  -- Take the id under the lock so that id order and chain order are the same.
  NEW.id := nextval(pg_get_serial_sequence('audit_log', 'id'));
  SELECT hash INTO NEW.prev_hash FROM audit_log ORDER BY id DESC LIMIT 1;
  NEW.hash := encode(sha256(convert_to(hayag_audit_payload(NEW), 'UTF8')), 'hex');
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER audit_log_chain BEFORE INSERT ON audit_log
  FOR EACH ROW EXECUTE FUNCTION hayag_audit_chain();
--> statement-breakpoint
-- Returns the first broken row, or nothing when the chain is intact.
CREATE OR REPLACE FUNCTION hayag_audit_verify() RETURNS TABLE (broken_id bigint)
  LANGUAGE sql STABLE AS $$
  SELECT a.id FROM (
    SELECT l.*, lag(l.hash) OVER (ORDER BY l.id) AS expected_prev FROM audit_log l
  ) a JOIN audit_log l ON l.id = a.id
  WHERE a.prev_hash IS DISTINCT FROM a.expected_prev
     OR a.hash IS DISTINCT FROM encode(sha256(convert_to(hayag_audit_payload(l), 'UTF8')), 'hex')
  ORDER BY a.id LIMIT 1
$$;
--> statement-breakpoint
ALTER TABLE disclosures ADD CONSTRAINT disclosures_non_negative
  CHECK (coalesce(total_assets, 0) >= 0 AND coalesce(total_liabilities, 0) >= 0);
--> statement-breakpoint
ALTER TABLE terms ADD CONSTRAINT terms_dates_ordered
  CHECK (ended_on IS NULL OR started_on IS NULL OR ended_on >= started_on);
--> statement-breakpoint
ALTER TABLE case_parties ADD CONSTRAINT case_parties_one_subject
  CHECK (num_nonnulls(person_id, organization_id) = 1);
