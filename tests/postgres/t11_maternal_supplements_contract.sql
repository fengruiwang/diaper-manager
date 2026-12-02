\echo T11-01 supplement family RPC and compatibility contract
BEGIN;
SELECT public.xb_test_assert(
 (SELECT count(*)=2 AND bool_and(relrowsecurity) FROM pg_class
  WHERE oid IN ('public.xb_maternal_supplements_documents'::regclass,'public.xb_maternal_supplements_requests'::regclass))
 AND NOT has_table_privilege('authenticated','public.xb_maternal_supplements_documents','SELECT,INSERT,UPDATE,DELETE')
 AND NOT has_table_privilege('authenticated','public.xb_maternal_supplements_requests','SELECT,INSERT,UPDATE,DELETE')
 AND NOT has_function_privilege('anon','public.xb_read_maternal_supplements(uuid)','EXECUTE')
 AND NOT has_function_privilege('anon','public.xb_put_maternal_supplements(uuid,bigint,uuid,jsonb)','EXECUTE')
 AND NOT has_function_privilege('anon','public.xb_check_maternal_supplements_request(uuid,uuid)','EXECUTE')
 AND has_function_privilege('authenticated','public.xb_read_maternal_supplements(uuid)','EXECUTE')
 AND has_function_privilege('authenticated','public.xb_put_maternal_supplements(uuid,bigint,uuid,jsonb)','EXECUTE')
 AND has_function_privilege('authenticated','public.xb_check_maternal_supplements_request(uuid,uuid)','EXECUTE'),
 'supplement tables private, authenticated RPCs only');
SET LOCAL ROLE authenticated;
DO $$
DECLARE
 f constant uuid := 'f1300000-0000-4000-8000-000000000001';
 other_f constant uuid := 'f1300000-0000-4000-8000-000000000002';
 req_a constant uuid := 'a1310000-0000-4000-8000-000000000001';
 req_b constant uuid := 'a1310000-0000-4000-8000-000000000002';
 req_c constant uuid := 'a1310000-0000-4000-8000-000000000003';
 empty_body constant jsonb := '{"schemaVersion":1,"initialized":false,"supplements":[],"plans":[],"records":[]}';
 first_body constant jsonb := '{"schemaVersion":1,"initialized":true,"supplements":[{"id":"s","name":"钙剂","order":0,"createdAt":"2026-12-02T01:00:00Z","updatedAt":"2026-12-02T01:00:00Z","availability":[{"date":"2026-12-02","enabled":true,"createdAt":"2026-12-02T01:00:00Z"}]}],"plans":[{"id":"p","supplementId":"s","effectiveDate":"2026-12-02","createdAt":"2026-12-02T01:00:00Z","brand":"","spec":"","category":"daily","targetCount":null,"defaultQuantity":null,"unit":null}],"records":[]}';
 next_body jsonb;
 bad jsonb;
 old_health jsonb;
BEGIN
 PERFORM set_config('xb.test.role','authenticated',true);
 PERFORM set_config('xb.test.uid','t09-health-a',true);
 old_health:=public.xb_read_maternal_health(f);
 PERFORM public.xb_test_assert(public.xb_read_maternal_supplements(f)=jsonb_build_object('family_id',f,'revision',0,'body',empty_body),'independent empty revision');
 next_body:=first_body||'{"records":[{"id":"r","supplementId":"s","planId":"p","date":"2026-12-02","time":"09:30:00","quantity":1.25,"unit":"片","brand":"","spec":"","note":"","createdAt":"2026-12-02T01:30:00Z","updatedAt":"2026-12-02T01:30:00Z"}]}'::jsonb;
 FOREACH bad IN ARRAY ARRAY[NULL::jsonb,'{}'::jsonb,empty_body,
  first_body||'{"plans":null}'::jsonb,
  jsonb_set(first_body,'{plans,0,targetCount}','1.5'::jsonb),
  jsonb_set(first_body,'{plans,0,effectiveDate}','"2026-02-30"'::jsonb),
  jsonb_set(next_body,'{records,0,planId}','"wrong"'::jsonb),
  jsonb_set(next_body,'{records,0,quantity}','"1"'::jsonb),
  jsonb_set(next_body,'{records,0,time}','"24:00:00"'::jsonb),
  jsonb_set(next_body,'{records}',(next_body->'records')||(next_body->'records')),
  first_body||jsonb_build_object('large',repeat('x',4194304))
 ] LOOP
  BEGIN
   PERFORM public.xb_put_maternal_supplements(f,0,req_c,bad);
   RAISE EXCEPTION 'expected invalid supplement rejection';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
 END LOOP;
 PERFORM public.xb_test_assert(public.xb_put_maternal_supplements(f,0,req_a,first_body)->>'revision'='1','A initializes');
 PERFORM set_config('xb.test.uid','t09-health-b',true);
 PERFORM public.xb_test_assert(public.xb_read_maternal_supplements(f)->'body'=first_body,'B shares same supplement document');
 BEGIN
  PERFORM public.xb_put_maternal_supplements(f,0,req_b,first_body);
  RAISE EXCEPTION 'expected first initialization CAS conflict';
 EXCEPTION WHEN serialization_failure THEN NULL;
 END;
 PERFORM public.xb_test_assert(public.xb_put_maternal_supplements(f,1,req_b,next_body)->>'revision'='2','B records on shared document');
 PERFORM public.xb_test_assert(public.xb_check_maternal_supplements_request(f,req_a)->>'status'='NO_RECEIPT','receipt remains actor scoped');
 PERFORM set_config('xb.test.uid','t09-health-a',true);
 PERFORM public.xb_test_assert(public.xb_read_maternal_supplements(f)->'body'=next_body,'A sees B record and snapshot');
 PERFORM public.xb_test_assert(public.xb_put_maternal_supplements(f,0,req_a,first_body)->>'duplicate'='true'
  AND public.xb_check_maternal_supplements_request(f,req_a)->>'revision'='1','original UUID idempotent after later revision');
 BEGIN
  PERFORM public.xb_put_maternal_supplements(f,0,req_a,next_body);
  RAISE EXCEPTION 'expected reused UUID rejection';
 EXCEPTION WHEN unique_violation THEN NULL;
 END;
 PERFORM public.xb_test_assert(public.xb_read_maternal_health(f)=old_health,'supplement writes do not change health');
 PERFORM public.xb_test_assert(public.xb_put_maternal_health(f,(old_health->>'revision')::bigint,req_a,old_health->'body')->>'saved'='true'
  AND public.xb_read_maternal_supplements(f)->'body'=next_body,'old health client write does not delete supplement history');
 PERFORM set_config('xb.test.uid','t09-health-c',true);
 PERFORM public.xb_test_assert(public.xb_read_maternal_supplements(other_f)->'body'=empty_body,'different family remains empty');
 BEGIN
  PERFORM public.xb_read_maternal_supplements(f);
  RAISE EXCEPTION 'expected cross-family read denial';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
 BEGIN
  PERFORM public.xb_put_maternal_supplements(f,2,req_c,next_body);
  RAISE EXCEPTION 'expected cross-family write denial';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
 BEGIN
  PERFORM public.xb_check_maternal_supplements_request(f,req_a);
  RAISE EXCEPTION 'expected cross-family receipt denial';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
END $$;
RESET ROLE;
ROLLBACK;
\echo PASS T11-01 supplement shared document, CAS, payload validation and SQL 028 compatibility
