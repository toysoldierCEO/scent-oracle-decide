-- Local harness only. Never a production migration or a sensory data source.
DO $$ BEGIN
  IF current_setting('vesper.isolated_qa', true) IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'Proven isolated QA session required';
  END IF;
END $$;
SET ROLE postgres;
CREATE SCHEMA qa;
REVOKE ALL ON SCHEMA qa FROM PUBLIC, anon, authenticated;
CREATE TABLE qa.environment (
  project text PRIMARY KEY CHECK (project = 'vesper-isolated-qa'),
  synthetic boolean NOT NULL CHECK (synthetic),
  created_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO qa.environment VALUES ('vesper-isolated-qa', true, now());
CREATE TABLE qa.accounts (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id),
  label text NOT NULL,
  synthetic boolean NOT NULL DEFAULT true CHECK (synthetic)
);
CREATE TABLE qa.synthetic_observations (
  table_name text NOT NULL,
  record_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES qa.accounts(user_id),
  synthetic boolean NOT NULL DEFAULT true CHECK (synthetic),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (table_name, record_id)
);
CREATE FUNCTION qa.mark_synthetic_observation() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, qa AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM qa.accounts WHERE user_id = NEW.user_id AND synthetic) THEN
    RAISE EXCEPTION 'Only registered synthetic QA accounts can record local test observations';
  END IF;
  IF TG_TABLE_NAME IN ('daily_layer_wear_memory_v1', 'layer_recommendation_feedback_v1') THEN
    NEW.presentation_payload := coalesce(NEW.presentation_payload, '{}'::jsonb)
      || '{"_qa":{"synthetic":true,"project":"vesper-isolated-qa","sensory_observation":false}}'::jsonb;
  END IF;
  RETURN NEW;
END $$;
CREATE FUNCTION qa.register_synthetic_observation() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, qa AS $$
BEGIN
  INSERT INTO qa.synthetic_observations(table_name, record_id, user_id)
  VALUES (TG_TABLE_NAME, NEW.id, NEW.user_id) ON CONFLICT DO NOTHING;
  RETURN NEW;
END $$;
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['wear_events','layer_wear_events','daily_layer_wear_memory_v1','layer_recommendation_feedback_v1'] LOOP
    EXECUTE format('CREATE TRIGGER qa_require_synthetic BEFORE INSERT ON public.%I FOR EACH ROW EXECUTE FUNCTION qa.mark_synthetic_observation()', t);
    EXECUTE format('CREATE TRIGGER qa_register_synthetic AFTER INSERT ON public.%I FOR EACH ROW EXECUTE FUNCTION qa.register_synthetic_observation()', t);
  END LOOP;
END $$;
REVOKE ALL ON ALL TABLES IN SCHEMA qa FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qa FROM PUBLIC, anon, authenticated;
