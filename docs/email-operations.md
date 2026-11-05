# Arrexia email operations

Operational guide for Arrexia sending identity and inbound mail routing. The application centralizes outbound identities in `lib/email/identities.ts`. Real mailboxes and aliases are configured outside the codebase.

## Launch sending identity

Application-generated Resend email selects an authenticated From identity centrally by category:

```
General / newsletter / application auth: Arrexia <hello@arrexia.app>
Support / workspace reply verification / settings test: Arrexia <support@arrexia.app>
Invoices / subscription billing: Arrexia <billing@arrexia.app>
Reminders / collections: Arrexia <collections@arrexia.app>
Sales (reserved identity; no server-side sales workflow): Arrexia <sales@arrexia.app>
```

Category-specific Reply-To addresses route replies to the correct team:

Existing Reply-To overrides and mappings remain the fallback for workspaces without
an active verified address. The unreleased workspace-routing cutover uses that
address for invoices and reminders; see `workspace-customer-reply-routing.md` for
the required migration and application release order. Workspace custom SMTP From
behavior is unchanged. Supabase Auth SMTP remains separately configured as hello.
Frozen billing requests retain their saved From, Reply-To and idempotency key;
only newly prepared requests select the category identity.

| Category | Reply-To |
|---|---|
| Authentication (Supabase Auth) | `support@arrexia.app` |
| Invoice delivery / billing notifications | `billing@arrexia.app` |
| Payment reminders / collections | `collections@arrexia.app` |
| Sales / demo enquiries | `sales@arrexia.app` |
| General website enquiries | `hello@arrexia.app` |
| Support | `support@arrexia.app` |

## Inbound addresses required outside the app

These addresses must exist operationally before launch. They may be real mailboxes or aliases forwarding to the operational inbox:

- `hello@arrexia.app`
- `support@arrexia.app`
- `billing@arrexia.app`
- `collections@arrexia.app`
- `sales@arrexia.app`

All five may initially forward to one protected operational inbox.

## Deployment gate — do not deploy without this

**Application deployment must not go to production until one of these is configured in the deployment environment:**

```bash
ARREXIA_EMAIL_FROM="Arrexia <hello@arrexia.app>"
# or backward-compatible alias:
EMAIL_FROM="Arrexia <hello@arrexia.app>"
```

Preferred value: `ARREXIA_EMAIL_FROM="Arrexia <hello@arrexia.app>"`.

These variables remain required for legacy uncategorized sender helpers and sandbox
readiness checks. Categorized application sends use the policy identities above,
not the hidden global From value. No new category environment variables are needed.
Do not configure `noreply@arrexia.app` or a personal inbox as the legacy sender.

## Deployment gate — inbound aliases before Reply-To routing

**Do not enable category Reply-To routing in production until all five inbound aliases exist and have been tested:**

- `hello@arrexia.app`
- `support@arrexia.app`
- `billing@arrexia.app`
- `collections@arrexia.app`
- `sales@arrexia.app`

Until aliases are verified, replies to invoice, reminder, and auth mail may not reach anyone even if outbound delivery succeeds.

Each alias must be tested by sending a real inbound message and replying. All five may forward to one protected operational inbox for launch.

## Important distinctions

1. **Resend domain verification** proves sending authorization. It does not create inboxes.
2. **Resend Receiving** is optional. Do not enable it unless Arrexia needs programmatic inbound processing.
3. Inbound mail may be handled by Cloudflare Email Routing, Google Workspace, Zoho Mail, Microsoft 365, or another provider.
4. Do not add conflicting MX records without understanding the existing `send.arrexia.app` Resend MAIL FROM record.
5. The `send.arrexia.app` MX record supports sending/return-path infrastructure. It is not necessarily an inbox for `@arrexia.app`.
6. Test each alias by sending a real inbound message and replying.

## Launch checklist (manual)

For each alias (`hello`, `support`, `billing`, `collections`, `sales`):

- [ ] Alias or mailbox exists
- [ ] Forwards successfully to the operational inbox
- [ ] Reply from the operational inbox works
- [ ] SPF / DKIM / DMARC still pass on outbound mail
- [ ] No forwarding loop
- [ ] No catch-all unless intentionally enabled
- [ ] Operational inbox protected with MFA

## Application contact flows today

The public Contact page uses `mailto:` links only. There is no server-side contact-form sender yet.

| Channel | Destination |
|---|---|
| General enquiries and partnerships | `hello@arrexia.app` |
| Technical support | `support@arrexia.app` |
| Enterprise / Contact Sales | `sales@arrexia.app` |

Contact Sales / Enterprise CTAs use `getEnterpriseContactHref()` and open `mailto:sales@arrexia.app`.

When a server-side form is added:

- Internal notification → `ARREXIA_EMAIL_TO_GENERAL` or `ARREXIA_EMAIL_TO_SALES`
- Reply-To → validated submitter email only
- From → the centrally selected authenticated category identity, never visitor input

Never use a visitor address as the SMTP/Resend `From` header.

## Supabase Auth email

Authentication email is configured in the Supabase Dashboard (SMTP), not via `RESEND_API_KEY`.

Recommended dashboard fields:

| Field | Value |
|---|---|
| Sender name | `Arrexia` |
| Sender email | `hello@arrexia.app` |
| Reply-To (if supported) | `support@arrexia.app` |

See `docs/authentication-email-branding.md` for template sync and redirect configuration.


## Controlled category-From release

1. Review and commit this focused diff separately; record the exact revision. No
   migration is required; do not reinstall phase-1 verification or F14.
2. Confirm Resend permits all five policy senders on the already verified domain.
   Preserve RESEND_API_KEY, all ARREXIA_EMAIL_REPLY_TO_* and ARREXIA_EMAIL_TO_*
   mappings, custom SMTP settings and Supabase Auth SMTP. Set the legacy
   ARREXIA_EMAIL_FROM (or EMAIL_FROM) to Arrexia <hello@arrexia.app> if it differs;
   no hidden current value is assumed here.
3. Make a clean committed-source candidate using the established existing Vercel
   project/scope and pinned CLI workflow. Preserve deployment protection. The
   previous j7yeyy2o9 candidate does not contain this uncommitted correction.
4. Before sending any controlled verification email, choose and inspect its actual
   trusted NEXT_PUBLIC_APP_URL. getConfiguredAppUrl prefers that variable; only
   VERCEL_ENV=preview falls back to VERCEL_URL. A staged production candidate
   (--prod --skip-domain) otherwise generates https://arrexia.app links, reaching
   the live application, not its candidate hostname. Current candidate environment
   values and generated links have not been inspected; the saved candidate log
   establishes Production classification only. Use a reviewed candidate-specific
   origin and staff protection access without an Arrexia login, or defer true
   generated-link acceptance until approved canonical promotion. Never embed a
   protection-bypass secret in the email URL or disable deployment protection.
5. With separate permission for real mail, deliver to controlled mailboxes only.
   Inspect original headers: category From, unchanged Reply-To, SPF/DKIM/DMARC;
   test logged-out GET/no activation and explicit confirmation POST. Check provider
   click/open tracking is disabled for verification and no token/URL/body capture
   in application, analytics or proxy logs. Confirm inbound aliases independently.
6. Approve and promote that exact inspected candidate, then check domain identity
   and controlled mailbox behavior. Do not automatically change reply routing.
   On failure restore the actual prior application revision, preserving verification
   data/audit history and frozen billing attempts. No migration rollback, queue
   rewrite, credential change or broad retry is part of this sender correction.
