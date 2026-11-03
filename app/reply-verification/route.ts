import { randomBytes } from "node:crypto";

// Standalone HTML deliberately bypasses the application layout and its analytics.
// The fragment is never part of the HTTP request. GET has no database side effects.
export async function GET() {
  const nonce = randomBytes(24).toString("base64");
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><meta name="robots" content="noindex,nofollow"><title>Confirm customer reply address</title><style nonce="${nonce}">html{color-scheme:light dark}body{font-family:system-ui,sans-serif;margin:0;padding:1.5rem;background:Canvas;color:CanvasText}main{max-width:34rem;margin:auto}h1{font-size:1.5rem}p{line-height:1.6;overflow-wrap:anywhere}button{font:inherit;padding:.75rem 1rem;max-width:100%;white-space:normal}button:disabled{opacity:.6}</style></head>
<body><main><h1>Confirm customer reply address</h1><p>Confirm only if you expect this mailbox to receive this workspace’s customer replies. Opening this page does not verify the address.</p><p>No Arrexia account is required. This link can confirm only the address already selected by the workspace administrator.</p><button id="confirm" type="button" disabled>Confirm reply address</button><p id="message" role="status" aria-live="polite"></p></main>
<script nonce="${nonce}">
let workspace = "", token = "", revision = 0, busy = false;
const button = document.getElementById("confirm"), message = document.getElementById("message");
const valid = () => /^[0-9a-f-]{36}$/i.test(workspace) && /^[A-Za-z0-9_-]{43}$/.test(token);
function readProof() {
  const fragment = new URLSearchParams(window.location.hash.slice(1));
  workspace = fragment.get("workspace") || ""; token = fragment.get("token") || ""; revision++;
  window.history.replaceState(null, "", window.location.pathname);
  button.disabled = busy || !valid();
  message.textContent = valid() ? "" : "This link is invalid or missing. Ask your workspace admin for a new verification email.";
}
readProof();
window.addEventListener("hashchange", readProof);
button.addEventListener("click", async () => {
  if (busy || !valid()) return;
  button.disabled = true; busy = true;
  const submittedRevision = revision;
  try {
    const response = await fetch("/api/reply-verification", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({workspace, token}), cache: "no-store", credentials: "omit" });
    if (submittedRevision !== revision) return;
    message.textContent = response.ok ? "Address verified. Customer emails continue using existing routing until the separate rollout." : "The link is invalid, expired, already used or replaced. Ask your workspace administrator for a new verification email.";
    if (response.ok) { token = ""; workspace = ""; }
    else button.disabled = false;
  } catch { if (submittedRevision === revision) { message.textContent = "Confirmation could not be checked. Try again; your admin can check Settings if it already succeeded."; button.disabled = false; } }
  finally { busy = false; if (submittedRevision !== revision) button.disabled = !valid(); }
});
</script></body></html>`;
  return new Response(html, { headers: {
    "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex, nofollow",
    "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
  } });
}
