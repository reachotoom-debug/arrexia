import { createHash, randomBytes } from "node:crypto";

export type ReplyState = {
  active: string | null;
  verifiedAt?: string | null;
  pending: { address: string; expiresAt: string; delivery: string } | null;
};
export type ReplyRpcInput = {
  p_workspace: string; p_actor: string | null; p_operation: string;
  p_address?: string | null; p_token_hash?: string | null;
};
type Dependencies = {
  origin: string;
  rpc: (input: ReplyRpcInput) => Promise<ReplyState>;
  send: (input: { to: string; subject: string; text: string }) => Promise<{ success: boolean; uncertain?: boolean }>;
};

export function verificationDigest(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function normalizeReplyAddress(value: string): string {
  if (/[\r\n]/.test(value)) throw new Error("Enter one valid email address.");
  const address = value.trim();
  if (address.length > 320 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(address)) {
    throw new Error("Enter one valid email address.");
  }
  const at = address.lastIndexOf("@");
  return address.slice(0, at + 1) + address.slice(at + 1).toLowerCase();
}

export async function requestReplyVerification(input: {
  workspaceId: string; actorId: string; address?: string; resend: boolean;
}, deps: Dependencies): Promise<{ delivery: string }> {
  const origin = new URL(deps.origin);
  if (origin.protocol !== "https:" && !(origin.protocol === "http:" && ["localhost", "127.0.0.1"].includes(origin.hostname))) {
    throw new Error("Verification origin is not configured safely.");
  }
  const address = input.resend ? null : normalizeReplyAddress(input.address ?? "");
  const token = randomBytes(32).toString("base64url");
  const digest = verificationDigest(token);
  const base = { p_workspace: input.workspaceId, p_actor: input.actorId, p_token_hash: digest };
  const state = await deps.rpc({ ...base, p_operation: input.resend ? "resend" : "request", p_address: address });
  if (!state.pending) throw new Error("Verification request was not created.");
  // Fragment keeps the bearer token out of server URL/access logs. No tracking links.
  const url = new URL("/reply-verification", origin.origin);
  url.hash = new URLSearchParams({ workspace: input.workspaceId, token }).toString();
  let delivery = "uncertain";
  try {
    const result = await deps.send({ to: state.pending.address,
      subject: "Verify your workspace customer reply address",
      text: `Someone authorized for your Arrexia workspace selected this mailbox for customer replies. Confirm only if you expect this request.\n\n${url.toString()}\n\nThe link expires in 24 hours. Opening it does not confirm; use the confirmation button. If unexpected, ignore this email. Customer sending still uses existing routing until a separate rollout.` });
    delivery = result.success ? "sent" : result.uncertain ? "uncertain" : "failed";
  } catch {
    // Never propagate provider payloads, recipient addresses or bearer URLs to logs/UI.
    delivery = "uncertain";
  }
  await deps.rpc({ ...base, p_operation: `delivery_${delivery}` });
  return { delivery };
}
