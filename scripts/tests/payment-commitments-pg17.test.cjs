const { test } = require("node:test");
const assert = require("node:assert/strict");
const { execFile, execFileSync } = require("node:child_process");
const { mkdtempSync, readFileSync } = require("node:fs");
const { join } = require("node:path");
const net = require("node:net");
const { exe, env } = require("./local-postgres-config.cjs");

const ws = "20000000-0000-0000-0000-000000000001";
const otherWs = "20000000-0000-0000-0000-000000000002";
const invoice = "30000000-0000-0000-0000-000000000001";
const otherInvoice = "30000000-0000-0000-0000-000000000002";
const raceInvoice = "30000000-0000-0000-0000-000000000003";
const lockedInvoice = "30000000-0000-0000-0000-000000000004";
const owner = "10000000-0000-0000-0000-000000000001";
const member = "10000000-0000-0000-0000-000000000002";
const admin = "10000000-0000-0000-0000-000000000003";
const receipt = n => `40000000-0000-0000-0000-00000000000${n}`;
const fixture = `
create role authenticated;
create role anon;
create role service_role;
create schema auth;
create function auth.uid() returns uuid language sql as $$
  select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
$$;
create table workspaces(id uuid primary key);
create table workspace_members(workspace_id uuid, user_id uuid, role text, primary key(workspace_id,user_id));
create table settings(workspace_id uuid primary key, timezone text);
create table invoices(id uuid primary key, workspace_id uuid not null, currency text, archived_at timestamptz, status text, amount numeric);
create table payments(id uuid primary key, workspace_id uuid, invoice_id uuid, currency text, status text,
  payment_date date, archived_at timestamptz, amount numeric, net_amount numeric, created_at timestamptz);
create view invoices_view as select i.id,i.workspace_id,i.status base_status,
  greatest(i.amount - coalesce((select sum(coalesce(p.net_amount,p.amount)) from payments p where
    p.invoice_id=i.id and p.workspace_id=i.workspace_id and p.archived_at is null
    and (p.status in ('paid','completed') or p.status is null)),0),0) outstanding
  from invoices i;
insert into workspaces values ('${ws}'), ('${otherWs}');
insert into workspace_members values ('${ws}','${owner}','owner'), ('${ws}','${admin}','admin'), ('${ws}','${member}','member');
insert into settings values ('${ws}','Asia/Amman'), ('${otherWs}','UTC');
insert into invoices values ('${invoice}','${ws}','JOD',null,'sent',100),
  ('${otherInvoice}','${otherWs}','USD',null,'sent',100), ('${raceInvoice}','${ws}','JPY',null,'sent',100),
  ('${lockedInvoice}','${ws}','JOD',null,'sent',100);
`;
const as = (user, body) => `set role authenticated; select set_config('request.jwt.claim.sub','${user}',false); ${body}`;
const call = (id, seq, op, args) =>
  `select manage_invoice_payment_commitment('${ws}','${id}',${seq},'${op}','${JSON.stringify(args)}');`;
const terms = (amount = "50", date = "2099-01-01") => ({ amount, date, confirmed: true });
const read = id => `select read_invoice_payment_commitments('${ws}',array['${id}'::uuid])->'${id}';`;
const insert = (n, opts = {}) => {
  const { date = "(clock_timestamp() at time zone 'Asia/Amman')::date", created = "clock_timestamp()",
    status = "completed", currency = "JOD", amount = 30, id = invoice, workspace = ws } = opts;
  return `insert into payments values ('${receipt(n)}','${workspace}','${id}','${currency}','${status}',
    ${date},null,${amount},null,${created});`;
};

test("disposable PostgreSQL 17 commitment authorization, concurrency, evidence and lifecycle", { timeout: 90000 }, async () => {
  const exec = (name, args, options = {}) => execFileSync(exe(name), args, { env, windowsHide: true, ...options });
  assert.match(exec("postgres", ["--version"], { encoding: "utf8" }), /PostgreSQL\) 17\./);
  const dir = mkdtempSync(join(process.cwd(), "tmp", "payment-commitments-pg17-"));
  const data = join(dir, "data");
  const server = net.createServer();
  await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  const port = String(server.address().port);
  await new Promise(resolve => server.close(resolve));
  const psql = ["-X", "-qAt", "-h", "127.0.0.1", "-p", port, "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1"];
  const sql = input => exec("psql", psql, { input, encoding: "utf8", timeout: 20000, stdio: "pipe" }).trim();
  const asyncSql = input => new Promise(resolve => {
    const child = execFile(exe("psql"), psql, { env, windowsHide: true, timeout: 20000 }, (error, stdout, stderr) =>
      resolve({ error, stdout, stderr }));
    child.stdin.end(input);
  });
  const state = (user = owner) => JSON.parse(sql(as(user, read(invoice))).split("\n").at(-1));
  exec("initdb", ["-D", data, "-U", "postgres", "-A", "trust", "--no-locale", "-E", "UTF8"]);
  try {
    exec("pg_ctl", ["-D", data, "-l", join(dir, "postgres.log"), "-o", `-p ${port} -h 127.0.0.1`, "-w", "start"], { stdio: "ignore" });
    assert.equal(sql("select current_setting('server_version_num')::int/10000"), "17");
    sql(fixture);
    sql(readFileSync("supabase/migrations/20261203090000_invoice_payment_commitments.sql", "utf8"));
    sql(readFileSync("scripts/db/payment-commitments.integration.sql", "utf8"));
    assert.throws(() => sql(as(member, call(invoice, 2, "record", terms()))), /management access denied/i);
    assert.throws(() => sql(as(member, `select read_invoice_payment_commitment_history('${ws}','${invoice}');`)), /history access denied/i);
    assert.throws(() => sql(as(owner, "select * from invoice_payment_commitment_events;")), /permission denied/i);
    assert.throws(() => sql(as(admin, call(invoice, 2, "record", { ...terms(), confirmed: false }))), /confirm the customer/i);
    assert.throws(() => sql(as(admin, call(invoice, 2, "record", terms("60", "2000-01-01")))), /past promised date/i);
    assert.equal(sql(`select invoice_commitment_business_date('${ws}','2026-01-01 21:30:00+00')`), "2026-01-02");
    sql(insert(1, { created: "'2000-01-01T00:00:00Z'", amount: 1 }));
    sql(as(admin, call(invoice, 2, "record", { ...terms("60", "2000-01-01"), reason:"Recorded from customer call" })));
    const open = state(member);
    assert.equal(open.state, "past_date");
    assert.throws(() => sql(as(owner, call(invoice, 3, "attribute", { paymentId: receipt(1), reason:"Old" }))), /not attributable/i);
    sql(insert(2, { amount: 20 }) + insert(3, { amount: 30 }) + insert(4, { amount: 5, currency:"USD" }) +
      insert(5, { amount: 5, status:"refunded" }) + insert(6, { amount: 5, date:"null" }));
    for (const n of [4,5,6]) {
      assert.throws(() => sql(as(owner, call(invoice, 3, "attribute", { paymentId:receipt(n), reason:"Check" }))), /not attributable/i);
    }
    assert.throws(() => sql(as(owner, call(invoice, 3, "attribute", { paymentId: receipt(2) }))), /same-day/i);
    const attrib = (seq,n) => as(owner, call(invoice, seq, "attribute", { paymentId: receipt(n), reason:"Reconciled receipt against customer report" }));
    sql(attrib(3,2));
    assert.deepEqual([state().commitmentId,state().termsVersion,state().attributed,state().sequence], [open.commitmentId,1,"20",4]);
    assert.throws(() => sql(attrib(4,2)), /already attributed/i);
    assert.throws(() => sql(as(owner, call(invoice,4,"amend",terms("10")))), /prior evidence/i);
    const amendment = as(owner, call(invoice,4,"amend",{...terms("25"),replaceTerms:true}));
    sql(amendment);
    assert.deepEqual([state().commitmentId,state().termsVersion,state().attributed], [open.commitmentId,2,"0"]);
    assert.throws(() => sql(attrib(5,3)), /not attributable/i);
    sql(insert(7, { amount: 30 }));
    sql(attrib(5,7));
    assert.equal(state().state,"fulfilled");
    assert.equal(state().attributed,"25");
    sql(`update payments set status='reversed' where id='${receipt(7)}';`);
    assert.equal(state().state,"needs_review");
    assert.equal(state().attributed,null);
    const history = JSON.parse(sql(as(admin, `select read_invoice_payment_commitment_history('${ws}','${invoice}',6);`)).split("\n").at(-1));
    assert.deepEqual(history.map(row => row.sequence),[5,4,3,2,1]);
    assert.equal(history[1].attributed,"20");
    assert.throws(() => sql(as(owner, call(raceInvoice,0,"record",terms("50.5")))), /currency precision/i);
    const race = as(owner, call(raceInvoice,0,"record",terms("50")));
    const attempts = await Promise.all([asyncSql(race),asyncSql(race)]);
    assert.equal(attempts.filter(result=>!result.error).length,1);
    assert.match(attempts.find(result=>result.error).stderr,/changed; refresh/i);
    sql(as(owner,call(invoice,6,"cancel",{})));
    sql(as(owner,call(invoice,7,"record",terms("10"))));
    sql(insert(8,{amount:100}));
    assert.equal(state().state,"settled_unverified");
    const update = asyncSql(`begin; select id from invoices where id='${lockedInvoice}' for update;
      ${insert(9,{id:lockedInvoice,amount:75})} select pg_sleep(2); commit;`);
    let locked = false;
    for (let check=0;check<15 && !locked;check++) {
      locked = sql("select count(*) from pg_stat_activity where wait_event='PgSleep'")==="1";
      if (!locked) await new Promise(resolve=>setTimeout(resolve,100));
    }
    const racedCommitment = await asyncSql(as(owner,call(lockedInvoice,0,"record",terms("50"))));
    assert.equal((await update).error,null);
    assert.ok(locked,"The payment transaction held the invoice lock before the commitment was attempted");
    assert.match(racedCommitment.stderr,/exceeds outstanding/i);
  } finally {
    exec("pg_ctl", ["-D", data, "-m", "fast", "-w", "stop"], { stdio: "ignore" });
  }
});
