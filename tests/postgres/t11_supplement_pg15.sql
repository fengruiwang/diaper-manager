\set ON_ERROR_STOP on
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE anon NOLOGIN;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS text LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('xb.test.uid',true),''); $$;
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('xb.test.role',true),''); $$;
CREATE FUNCTION public.xb_test_assert(ok boolean,label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'test_assertion_failed: %',label; END IF; END;
$$;
\i cloudbase/sql/001_shared_foundation.sql
INSERT INTO public.families(id,display_name,owner_uid) VALUES('f1300000-0000-4000-8000-000000000001','SYNTHETIC','t09-health-a');
INSERT INTO public.family_members(family_id,user_uid,member_role) VALUES('f1300000-0000-4000-8000-000000000001','t09-health-a','owner');
INSERT INTO public.family_app_access(family_id,user_uid,app_code,granted_by) VALUES('f1300000-0000-4000-8000-000000000001','t09-health-a','xb','t09-health-a');
\i cloudbase/sql/029_xb_maternal_supplements_DRAFT_DO_NOT_DEPLOY.sql
SELECT public.xb_test_assert(to_regprocedure('pg_catalog.pg_input_is_valid(text,text)') IS NULL,'PG15 lacks PG16 function');
SELECT public.xb_test_assert(NOT xb_private.xb_supplement_valid_date('2026-02-30') AND NOT xb_private.xb_supplement_valid_timestamp('not-a-timestamp') AND xb_private.xb_supplement_valid_date('2026-12-02') AND xb_private.xb_supplement_valid_timestamp('2026-12-02T01:00:00Z'),'compatible cast validation');
\i tests/postgres/t11_supplement_year.sql
\echo PASS T11-05A PG15 compatibility with actual 001 foundation and SQL029
