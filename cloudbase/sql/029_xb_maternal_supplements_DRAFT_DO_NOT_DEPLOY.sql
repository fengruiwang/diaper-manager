-- T11-01 independent family supplement document. DRAFT: DO NOT DEPLOY.
-- Same CAS/receipt semantics as SQL 028; no changes to SQL 028 tables or RPCs.
-- Depends on 001 shared foundation. Application roles use the family-scoped RPCs.
BEGIN;

-- PostgreSQL 11+ provides sha256(bytea); avoid the PG16-only pg_input_is_valid.
-- These private helpers retain date/timestamp cast validation on older versions.
CREATE FUNCTION xb_private.xb_supplement_valid_date(p_value text)
RETURNS boolean LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $$
BEGIN
 RETURN p_value::date IS NOT NULL;
EXCEPTION WHEN data_exception THEN RETURN false;
END;
$$;
CREATE FUNCTION xb_private.xb_supplement_valid_timestamp(p_value text)
RETURNS boolean LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $$
BEGIN
 RETURN p_value::timestamptz IS NOT NULL;
EXCEPTION WHEN data_exception THEN RETURN false;
END;
$$;
REVOKE ALL ON FUNCTION xb_private.xb_supplement_valid_date(text), xb_private.xb_supplement_valid_timestamp(text) FROM PUBLIC, anon, authenticated;

CREATE TABLE public.xb_maternal_supplements_documents (
 family_id uuid PRIMARY KEY REFERENCES public.families(id) ON DELETE RESTRICT,
 payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
 revision bigint NOT NULL CHECK (revision >= 0),
 updated_by text NOT NULL CHECK (char_length(updated_by) BETWEEN 1 AND 128),
 updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.xb_maternal_supplements_requests (
 family_id uuid NOT NULL REFERENCES public.xb_maternal_supplements_documents(family_id) ON DELETE RESTRICT,
 request_id uuid NOT NULL,
 expected_revision bigint NOT NULL CHECK (expected_revision >= 0),
 resulting_revision bigint NOT NULL CHECK (resulting_revision = expected_revision + 1),
 body_sha256 bytea NOT NULL CHECK (octet_length(body_sha256) = 32),
 actor_uid text NOT NULL CHECK (char_length(actor_uid) BETWEEN 1 AND 128),
 committed_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (family_id, request_id)
);

ALTER TABLE public.xb_maternal_supplements_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.xb_maternal_supplements_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.xb_maternal_supplements_documents, public.xb_maternal_supplements_requests
 FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.xb_read_maternal_supplements(p_family_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $read$
DECLARE
 v_revision bigint;
 v_payload jsonb;
BEGIN
 IF NOT xb_private.can_use_app(p_family_id, 'xb') THEN
  RAISE EXCEPTION 'maternal_supplements_permission_denied' USING ERRCODE = '42501';
 END IF;

 SELECT revision, payload INTO v_revision, v_payload
 FROM public.xb_maternal_supplements_documents WHERE family_id = p_family_id;

 RETURN jsonb_build_object('family_id', p_family_id,
  'revision', COALESCE(v_revision, 0),
  'body', COALESCE(v_payload, '{"schemaVersion":1,"initialized":false,"supplements":[],"plans":[],"records":[]}'::jsonb));
END;
$read$;

CREATE FUNCTION public.xb_put_maternal_supplements(
 p_family_id uuid, p_expected_revision bigint, p_request_id uuid, p_next_body jsonb
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $put$
DECLARE
 v_actor text;
 v_revision bigint;
 v_hash bytea;
 v_previous public.xb_maternal_supplements_requests%ROWTYPE;
 v_item jsonb;
 v_availability jsonb;
BEGIN
 IF NOT xb_private.can_use_app(p_family_id, 'xb') THEN
  RAISE EXCEPTION 'maternal_supplements_permission_denied' USING ERRCODE = '42501';
 END IF;
 v_actor := auth.uid();

 IF p_request_id IS NULL OR p_expected_revision IS NULL OR p_expected_revision < 0
   OR jsonb_typeof(p_next_body) IS DISTINCT FROM 'object'
   OR p_next_body->'schemaVersion' IS DISTINCT FROM '1'::jsonb
   OR p_next_body->'initialized' IS DISTINCT FROM 'true'::jsonb
   OR jsonb_typeof(p_next_body->'supplements') IS DISTINCT FROM 'array'
   OR jsonb_typeof(p_next_body->'plans') IS DISTINCT FROM 'array'
   OR jsonb_typeof(p_next_body->'records') IS DISTINCT FROM 'array'
   OR octet_length(p_next_body::text) > 4194304 THEN
  RAISE EXCEPTION 'invalid_maternal_supplements_document' USING ERRCODE = '22023';
 END IF;
 v_hash := sha256(convert_to(p_next_body::text, 'UTF8'));

 -- A first writer creates the row inside this transaction. The unique key
 -- serializes concurrent first writes, and the row lock covers later writes.
 INSERT INTO public.xb_maternal_supplements_documents (family_id, payload, revision, updated_by)
 VALUES (p_family_id, '{"schemaVersion":1,"initialized":false,"supplements":[],"plans":[],"records":[]}'::jsonb, 0, v_actor)
 ON CONFLICT (family_id) DO NOTHING;
 SELECT revision INTO STRICT v_revision
 FROM public.xb_maternal_supplements_documents WHERE family_id = p_family_id FOR UPDATE;

 SELECT * INTO v_previous FROM public.xb_maternal_supplements_requests
 WHERE family_id = p_family_id AND request_id = p_request_id;
 IF FOUND THEN
  IF v_previous.actor_uid <> v_actor OR v_previous.expected_revision <> p_expected_revision
    OR v_previous.body_sha256 <> v_hash THEN
   RAISE EXCEPTION 'maternal_supplements_request_id_reused' USING ERRCODE = '23505';
  END IF;
  RETURN jsonb_build_object('saved', true, 'duplicate', true, 'family_id', p_family_id,
   'request_id', p_request_id, 'revision', v_previous.resulting_revision);
 END IF;

 IF v_revision <> p_expected_revision THEN
  RAISE EXCEPTION 'maternal_supplements_revision_conflict' USING ERRCODE = '40001';
 END IF;

 -- Separate arrays keep historical plans and actual records linked, without
 -- requiring a child or changing the existing maternal-health document.
 IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_next_body->'supplements') AS e(item)
   GROUP BY item->>'id' HAVING count(*)>1) OR
  EXISTS (SELECT 1 FROM jsonb_array_elements(p_next_body->'plans') AS e(item)
   GROUP BY item->>'id' HAVING count(*)>1) OR
  EXISTS (SELECT 1 FROM jsonb_array_elements(p_next_body->'records') AS e(item)
   GROUP BY item->>'id' HAVING count(*)>1) THEN
  RAISE EXCEPTION 'invalid_maternal_supplements_record' USING ERRCODE = '22023';
 END IF;
 FOR v_item IN SELECT value FROM jsonb_array_elements(p_next_body->'supplements') LOOP
  IF jsonb_typeof(v_item) IS DISTINCT FROM 'object'
   OR jsonb_typeof(v_item->'id') IS DISTINCT FROM 'string'
   OR char_length(v_item->'id' #>> '{}') > 200
   OR char_length(btrim(v_item->'id' #>> '{}')) = 0
   OR jsonb_typeof(v_item->'name') IS DISTINCT FROM 'string'
   OR char_length(v_item->'name' #>> '{}') > 200
   OR char_length(btrim(v_item->'name' #>> '{}')) = 0
   OR (CASE WHEN jsonb_typeof(v_item->'order') = 'number' THEN
    (v_item->>'order')::numeric < 0 OR (v_item->>'order')::numeric > 9007199254740991
    OR (v_item->>'order')::numeric <> trunc((v_item->>'order')::numeric)
   ELSE true END)
   OR jsonb_typeof(v_item->'createdAt') IS DISTINCT FROM 'string'
   OR NOT xb_private.xb_supplement_valid_timestamp(v_item->'createdAt' #>> '{}')
   OR jsonb_typeof(v_item->'updatedAt') IS DISTINCT FROM 'string'
   OR NOT xb_private.xb_supplement_valid_timestamp(v_item->'updatedAt' #>> '{}')
   OR jsonb_typeof(v_item->'availability') IS DISTINCT FROM 'array' THEN
   RAISE EXCEPTION 'invalid_maternal_supplements_record' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(v_item->'availability') = 0 THEN RAISE EXCEPTION 'invalid_maternal_supplements_record' USING ERRCODE = '22023'; END IF;
  FOR v_availability IN SELECT value FROM jsonb_array_elements(v_item->'availability') LOOP
   IF jsonb_typeof(v_availability) IS DISTINCT FROM 'object'
    OR jsonb_typeof(v_availability->'date') IS DISTINCT FROM 'string'
   OR (v_availability->'date' #>> '{}') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
   OR NOT xb_private.xb_supplement_valid_date(v_availability->'date' #>> '{}')
    OR jsonb_typeof(v_availability->'enabled') IS DISTINCT FROM 'boolean'
    OR jsonb_typeof(v_availability->'createdAt') IS DISTINCT FROM 'string'
   OR NOT xb_private.xb_supplement_valid_timestamp(v_availability->'createdAt' #>> '{}') THEN
    RAISE EXCEPTION 'invalid_maternal_supplements_record' USING ERRCODE = '22023';
   END IF;
  END LOOP;
 END LOOP;
 FOR v_item IN SELECT value FROM jsonb_array_elements(p_next_body->'plans') LOOP
  IF jsonb_typeof(v_item) IS DISTINCT FROM 'object'
   OR jsonb_typeof(v_item->'id') IS DISTINCT FROM 'string'
   OR char_length(v_item->'id' #>> '{}') > 200
   OR char_length(btrim(v_item->'id' #>> '{}')) = 0
   OR jsonb_typeof(v_item->'supplementId') IS DISTINCT FROM 'string'
   OR char_length(v_item->'supplementId' #>> '{}') > 200
   OR char_length(btrim(v_item->'supplementId' #>> '{}')) = 0
   OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_next_body->'supplements') AS s(item)
    WHERE s.item->>'id'=v_item->>'supplementId')
   OR jsonb_typeof(v_item->'effectiveDate') IS DISTINCT FROM 'string'
   OR (v_item->'effectiveDate' #>> '{}') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
   OR NOT xb_private.xb_supplement_valid_date(v_item->'effectiveDate' #>> '{}')
   OR jsonb_typeof(v_item->'createdAt') IS DISTINCT FROM 'string'
   OR NOT xb_private.xb_supplement_valid_timestamp(v_item->'createdAt' #>> '{}')
   OR jsonb_typeof(v_item->'brand') IS DISTINCT FROM 'string'
   OR char_length(v_item->'brand' #>> '{}') > 200
   OR jsonb_typeof(v_item->'spec') IS DISTINCT FROM 'string'
   OR char_length(v_item->'spec' #>> '{}') > 200
   OR COALESCE(v_item->>'category','') NOT IN ('daily','occasional')
   OR (CASE WHEN jsonb_typeof(v_item->'targetCount') = 'number' THEN
    (v_item->'targetCount' #>> '{}')::numeric <= 0 OR (v_item->'targetCount' #>> '{}')::numeric > 1000
    OR (v_item->'targetCount' #>> '{}')::numeric <> round((v_item->'targetCount' #>> '{}')::numeric,0)
   ELSE v_item->'targetCount' IS DISTINCT FROM 'null'::jsonb END)
   OR (CASE WHEN jsonb_typeof(v_item->'defaultQuantity') = 'number' THEN
    (v_item->'defaultQuantity' #>> '{}')::numeric <= 0 OR (v_item->'defaultQuantity' #>> '{}')::numeric > 1000000
    OR (v_item->'defaultQuantity' #>> '{}')::numeric <> round((v_item->'defaultQuantity' #>> '{}')::numeric,3)
   ELSE v_item->'defaultQuantity' IS DISTINCT FROM 'null'::jsonb END)
   OR (v_item->'unit' IS DISTINCT FROM 'null'::jsonb AND
    (jsonb_typeof(v_item->'unit') IS DISTINCT FROM 'string' OR char_length(btrim(v_item->'unit' #>> '{}')) NOT BETWEEN 1 AND 40)) THEN
   RAISE EXCEPTION 'invalid_maternal_supplements_record' USING ERRCODE = '22023';
  END IF;
 END LOOP;
 FOR v_item IN SELECT value FROM jsonb_array_elements(p_next_body->'records') LOOP
  IF jsonb_typeof(v_item) IS DISTINCT FROM 'object'
   OR jsonb_typeof(v_item->'id') IS DISTINCT FROM 'string'
   OR char_length(v_item->'id' #>> '{}') > 200
   OR char_length(btrim(v_item->'id' #>> '{}')) = 0
   OR jsonb_typeof(v_item->'supplementId') IS DISTINCT FROM 'string'
   OR char_length(v_item->'supplementId' #>> '{}') > 200
   OR char_length(btrim(v_item->'supplementId' #>> '{}')) = 0
   OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_next_body->'supplements') AS s(item)
    WHERE s.item->>'id'=v_item->>'supplementId')
   OR (v_item->'planId' IS DISTINCT FROM 'null'::jsonb AND
    (jsonb_typeof(v_item->'planId') IS DISTINCT FROM 'string'
     OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_next_body->'plans') AS p(item)
     WHERE p.item->>'id'=v_item->>'planId' AND p.item->>'supplementId'=v_item->>'supplementId')))
   OR jsonb_typeof(v_item->'date') IS DISTINCT FROM 'string'
   OR (v_item->'date' #>> '{}') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
   OR NOT xb_private.xb_supplement_valid_date(v_item->'date' #>> '{}')
   OR jsonb_typeof(v_item->'time') IS DISTINCT FROM 'string'
   OR v_item->>'time' !~ '^([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]$'
   OR (CASE WHEN jsonb_typeof(v_item->'quantity') = 'number' THEN
    (v_item->'quantity' #>> '{}')::numeric <= 0 OR (v_item->'quantity' #>> '{}')::numeric > 1000000
    OR (v_item->'quantity' #>> '{}')::numeric <> round((v_item->'quantity' #>> '{}')::numeric,3)
   ELSE v_item->'quantity' IS DISTINCT FROM 'null'::jsonb END)
   OR (v_item->'unit' IS DISTINCT FROM 'null'::jsonb AND
    (jsonb_typeof(v_item->'unit') IS DISTINCT FROM 'string' OR char_length(btrim(v_item->'unit' #>> '{}')) NOT BETWEEN 1 AND 40))
   OR jsonb_typeof(v_item->'brand') IS DISTINCT FROM 'string'
   OR char_length(v_item->'brand' #>> '{}') > 200
   OR jsonb_typeof(v_item->'spec') IS DISTINCT FROM 'string'
   OR char_length(v_item->'spec' #>> '{}') > 200
   OR jsonb_typeof(v_item->'note') IS DISTINCT FROM 'string'
   OR char_length(v_item->'note' #>> '{}') > 500
   OR jsonb_typeof(v_item->'createdAt') IS DISTINCT FROM 'string'
   OR NOT xb_private.xb_supplement_valid_timestamp(v_item->'createdAt' #>> '{}')
   OR jsonb_typeof(v_item->'updatedAt') IS DISTINCT FROM 'string'
   OR NOT xb_private.xb_supplement_valid_timestamp(v_item->'updatedAt' #>> '{}') THEN
   RAISE EXCEPTION 'invalid_maternal_supplements_record' USING ERRCODE = '22023';
  END IF;
 END LOOP;

 UPDATE public.xb_maternal_supplements_documents
 SET payload = p_next_body, revision = v_revision + 1, updated_by = v_actor, updated_at = now()
 WHERE family_id = p_family_id;

 INSERT INTO public.xb_maternal_supplements_requests
  (family_id, request_id, expected_revision, resulting_revision, body_sha256, actor_uid)
 VALUES (p_family_id, p_request_id, p_expected_revision, v_revision + 1, v_hash, v_actor);

 RETURN jsonb_build_object('saved', true, 'duplicate', false, 'family_id', p_family_id,
  'request_id', p_request_id, 'revision', v_revision + 1);
END;
$put$;

CREATE FUNCTION public.xb_check_maternal_supplements_request(p_family_id uuid, p_request_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $receipt$
DECLARE
 v_revision bigint;
BEGIN
 IF NOT xb_private.can_use_app(p_family_id, 'xb') THEN
  RAISE EXCEPTION 'maternal_supplements_permission_denied' USING ERRCODE = '42501';
 END IF;
 IF p_request_id IS NULL THEN
  RAISE EXCEPTION 'invalid_maternal_supplements_request' USING ERRCODE = '22023';
 END IF;

 SELECT resulting_revision INTO v_revision FROM public.xb_maternal_supplements_requests
 WHERE family_id = p_family_id AND request_id = p_request_id AND actor_uid = auth.uid();
 IF NOT FOUND THEN
  RETURN jsonb_build_object('status', 'NO_RECEIPT', 'family_id', p_family_id,
   'request_id', p_request_id);
 END IF;

 RETURN jsonb_build_object('status', 'COMMITTED', 'family_id', p_family_id,
  'request_id', p_request_id, 'revision', v_revision);
END;
$receipt$;

REVOKE ALL ON FUNCTION public.xb_read_maternal_supplements(uuid),
 public.xb_put_maternal_supplements(uuid,bigint,uuid,jsonb),
 public.xb_check_maternal_supplements_request(uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.xb_read_maternal_supplements(uuid),
 public.xb_check_maternal_supplements_request(uuid,uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.xb_put_maternal_supplements(uuid,bigint,uuid,jsonb) TO authenticated;

COMMIT;
