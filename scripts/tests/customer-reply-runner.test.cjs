const {test}=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs');
test('independent customer-routing builder preserves exact receipt and atomic boundaries',()=>{
 const {build}=require('../db/build-customer-reply-runner.cjs'),b=build();
 const migration=fs.readFileSync('supabase/migrations/20261105090000_workspace_customer_reply_routing.sql','utf8').replaceAll('\r\n','\n');
 a.equal(b.version,'20261105090000');a.ok(b.runner.includes(migration));
 a.match(b.runner,/ARRAY\[v_new_migration\]::text\[\]/);a.match(b.runner,/pg_advisory_xact_lock/);a.match(b.runner,/SHARE ROW EXCLUSIVE/);
 a.match(b.preflight,/REPEATABLE READ READ ONLY/);a.match(b.preflight,/ROLLBACK;\s*$/);
 const executable=b.preflight.replace(/\$(cr_[a-z_]+)\$[\s\S]*?\$\1\$/g,"'quoted source'");
 a.doesNotMatch(executable,/SELECT public\.|PERFORM public\.|INSERT INTO |CREATE FUNCTION/);
 a.doesNotMatch(b.runner,/EXECUTE v_migration;|build-workspace-reply-runner/);
});
