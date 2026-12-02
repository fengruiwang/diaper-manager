\echo T11-05A isolated one-year document (synthetic data)
\timing on
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('xb.test.role','authenticated',true);
SELECT set_config('xb.test.uid','t09-health-a',true);
DO $$
DECLARE
 f constant uuid := 'f1300000-0000-4000-8000-000000000001';
 rid constant uuid := 'a1310000-0000-4000-8000-000000000099';
 b jsonb;
 stamp timestamptz;
 elapsed_write numeric;
 elapsed_read numeric;
 response jsonb;
BEGIN
 SELECT jsonb_build_object('schemaVersion',1,'initialized',true,
 'supplements',(SELECT jsonb_agg(jsonb_build_object('id','s'||i,'name',(ARRAY['钙剂','铁剂','DHA','益生菌','爱乐维','叶酸'])[i+1],
 'order',i,'createdAt','2025-12-03T01:00:00Z','updatedAt','2025-12-03T01:00:00Z',
 'availability',jsonb_build_array(jsonb_build_object('date','2025-12-03','enabled',true,'createdAt','2025-12-03T01:00:00Z')))) FROM generate_series(0,5) i),
 'plans',(SELECT jsonb_agg(jsonb_build_object('id','p'||m||'-'||i,'supplementId','s'||i,'effectiveDate',to_char(date '2025-12-03'+m*30,'YYYY-MM-DD'),
 'createdAt','2025-12-03T01:00:00Z','brand','模拟产品 '||i||'-'||m,'spec','模拟规格 '||m,'category',CASE WHEN (i+m)%3=0 THEN 'occasional' ELSE 'daily' END,
 'targetCount',2,'defaultQuantity',1.25+m%3,'unit',CASE WHEN m%2=0 THEN '片' ELSE '粒' END)) FROM generate_series(0,11) m CROSS JOIN generate_series(0,5) i),
 'records',(SELECT jsonb_agg(jsonb_build_object('id','synthetic-record-'||d||'-'||n,'supplementId','s'||(n%6),'planId','p'||least(d/30,11)||'-'||(n%6),
 'date',to_char(date '2025-12-03'+d,'YYYY-MM-DD'),'time',lpad((8+n)::text,2,'0')||':00:00',
 'quantity',1.25+least(d/30,11)%3,'unit',CASE WHEN least(d/30,11)%2=0 THEN '片' ELSE '粒' END,
 'brand','模拟产品 '||(n%6)||'-'||least(d/30,11),'spec','模拟规格 '||least(d/30,11),'note','模拟服用记录',
 'createdAt',to_char(date '2025-12-03'+d,'YYYY-MM-DD')||'T12:00:00Z','updatedAt',to_char(date '2025-12-03'+d,'YYYY-MM-DD')||'T12:00:00Z'))
 FROM generate_series(0,364) d CROSS JOIN generate_series(0,7) n)) INTO b;
 PERFORM public.xb_test_assert(jsonb_array_length(b->'records')=2920 AND octet_length(b::text)<4194304,'year fixture size and count');
 stamp:=clock_timestamp();
 response:=public.xb_put_maternal_supplements(f,0,rid,b);
 elapsed_write:=extract(epoch FROM clock_timestamp()-stamp)*1000;
 PERFORM public.xb_test_assert(response->>'revision'='1','large save ACK');
 stamp:=clock_timestamp();
 response:=public.xb_read_maternal_supplements(f);
 elapsed_read:=extract(epoch FROM clock_timestamp()-stamp)*1000;
 PERFORM public.xb_test_assert(response->'body'=b,'large read exact document');
 RAISE NOTICE 'T11-05A_PG_METRICS version=% records=% jsonb_text_bytes=% save_ms=% read_ms=%',current_setting('server_version'),jsonb_array_length(b->'records'),octet_length(b::text),round(elapsed_write,2),round(elapsed_read,2);
END $$;
RESET ROLE;
ROLLBACK;
\echo PASS T11-05A isolated large document
