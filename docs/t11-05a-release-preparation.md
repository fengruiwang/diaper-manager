# T11-05A: SQL 029 and R3 pre-release handoff (not authorization)
 
Production SQL 028 remains unchanged. SQL 029 is independent and still named DRAFT_DO_NOT_DEPLOY until explicit authorization. Requires deployed 001 shared foundation (families, family access, xb_private.can_use_app), auth.uid(), anon/authenticated roles, SQL administrator with creation permissions, PostgreSQL SHA-256 bytea support (11+). Date/timestamp validation uses private cast helpers instead of PG16 pg_input_is_valid. Existing SQL 028 uses that PG16 function; do not modify it. Actual CloudBase version and transport size are unknown. In the CloudBase SQL console run only:

```sql
SHOW server_version;
SELECT to_regprocedure('pg_catalog.sha256(bytea)'),
       to_regprocedure('pg_catalog.pg_input_is_valid(text,text)');
SELECT to_regprocedure('xb_private.can_use_app(uuid,text)'),
       to_regprocedure('auth.uid()');
```

After approval and independent review, use the approved exact commit of SQL 029, check that its named objects do not already exist (no blind rerun), then execute the whole transaction once. Verify table/RPC presence and authenticated EXECUTE, anon denial; do not run synthetic fixtures against production. Then build R3 in a temporary directory with reviewed commit SHA:

```sh
node scripts/build-pages-v130-final.cjs --r3 --source <reviewed-40-char-sha> --output <absolute-temporary-directory>
node scripts/build-pages-v130-final.cjs --r3 --source <reviewed-40-char-sha> --output <absolute-temporary-directory> --check
```

R3 is a proposed identifier, not a release. Preserve original Pages path, manifest, configuration and all databases. Do not deploy before SQL is ready. Verify package resources, publish only upon authorization, then two accounts on Android: open/update (no uninstall or storage clearing), initialize, record, read from other account, manage, history, original baby/health features. Real RPC request/response limits are not established by isolated PostgreSQL results; verify with CloudBase documentation/support or authorized non-production environment. SQL 029 limit is 4 MiB of JSONB text, not the transport limit.

Rollback static Pages to previously accepted R2 if necessary; leave independent supplement SQL/data intact. Existing R2 does not read or erase supplement document. Do not drop tables or clear IndexedDB.
