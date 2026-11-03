const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
test('dedicated builder retains complete receipt and removes only transaction boundaries',()=>{
 const {build,splitMigration}=require('../db/build-workspace-reply-runner.cjs');
 const source=fs.readFileSync('supabase/migrations/20261103090000_workspace_reply_verification.sql','utf8').replaceAll('\r\n','\n');
 const {body}=splitMigration(source),out=build();
 assert.match(source,/\nBEGIN;\n/);assert.match(source,/\nCOMMIT;\n?$/);
 assert.match(body,/CREATE FUNCTION public.rpc_workspace_reply/);
 assert.doesNotMatch(body,/^BEGIN;|^COMMIT;/m);
 assert.ok(out.runner.includes(source));assert.match(out.runner,/ARRAY\[v_migration\]::text\[\]/);
 assert.match(out.runner,/pg_advisory_xact_lock/);assert.match(out.runner,/SHARE ROW EXCLUSIVE/);
 assert.match(out.preflight,/REPEATABLE READ READ ONLY/);assert.match(out.preflight,/ROLLBACK;\s*$/);
 const active=out.preflight.replace(/\$(reply_complete_migration|reply_expected|reply_catalog)\$[\s\S]*?\$\1\$/g,"'source literal'");
 assert.ok(!/PERFORM public\.|SELECT public\.|CREATE (?:TABLE|FUNCTION)|INSERT INTO /.test(active),'preflight active SQL is catalog/ledger-only');
 assert.throws(()=>splitMigration(source.replace('COMMIT;','ROLLBACK;')));
 assert.throws(()=>splitMigration(source.replace('BEGIN;','BEGIN;\nCOMMIT;\nBEGIN;')));
 assert.equal(out.version,'20261103090000');assert.equal(out.name,'workspace_reply_verification');
});
