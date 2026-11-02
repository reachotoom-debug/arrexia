const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

test('forward migration changes only rejected-row exception routing in the canonical function', () => {
  const read = file => fs.readFileSync(file, 'utf8').replaceAll('\r\n', '\n');
  const extract = text => text.match(/CREATE OR REPLACE FUNCTION public\.rpc_import_payments\([\s\S]*?\nEND;\n\$\$;/)[0];
  const original = extract(read('supabase/migrations/20260826120000_rpc_import_payments_lifecycle_hardening.sql'));
  const migration = read('supabase/migrations/20261028120000_payment_import_rejected_row_capacity.sql');
  const before = `                      v_error_msg := format(
                        'Payment exceeds invoice outstanding balance. Invoice %s: payment %s, available %s.',
                        v_invoice_number,
                        v_amount,
                        GREATEST(COALESCE(v_remaining, 0), 0)
                      );
                      v_skipped := v_skipped + 1;
                      v_errors := v_errors + 1;`;
  assert.equal(original.split(before).length, 2);
  const after = '                      -- The row exception handler rolls back capacity/tracking and counts once.\n' +
    before.replace('v_error_msg := format(', 'RAISE EXCEPTION USING MESSAGE = format(')
      .replace('\n                      v_skipped := v_skipped + 1;\n                      v_errors := v_errors + 1;', '');
  assert.equal(extract(migration), original.replace(before, after));
  assert.match(migration, /IF importer IS NULL THEN/);
  assert.match(migration, /DO \$f14_guard\$/);
  assert.match(migration, /EXECUTE \$f14_replacement\$/);
  const approved = JSON.parse(read('scripts/tests/fixtures/f14-approved-baseline.json'));
  const crypto = require('node:crypto');
  const body = require('./f14-reviewed-baseline.cjs').reviewedImporterBody(original.split('AS $$')[1].replace(/\n\$\$;$/, '')).replaceAll('\r\n','\n').trim();
  assert.equal(crypto.createHash('md5').update(body).digest('hex'), approved.bodyMd5);
  assert.ok(migration.includes(approved.bodyMd5));
  assert.ok(migration.includes(read('scripts/tests/fixtures/f14-baseline-catalog.sql').trim().replace(/;$/, '')));
  for (const [dependency, fingerprint] of Object.entries(approved.dependencies)) {
    assert.ok(migration.includes(JSON.stringify(dependency)+':'+JSON.stringify(fingerprint)));
  }
  assert.doesNotMatch(migration.replace(extract(migration), ''), /\b(?:GRANT|REVOKE|ALTER\s+TABLE|DROP)\b/);
});
