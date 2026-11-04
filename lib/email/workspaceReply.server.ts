import "server-only";
import { requireWorkspaceForApi } from "@/lib/auth/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { getConfiguredAppUrl } from "@/lib/config/appUrl";
import { getEmailIdentity } from "@/lib/email/identityConfig";
import { sendEmail } from "@/lib/email/sendEmail";
import { type ReplyRpcInput, type ReplyState, requestReplyVerification } from "./workspaceReplyVerification";

export async function requireReplyAdmin(workspaceId: string) {
  const access = await requireWorkspaceForApi(workspaceId);
  if (!access.ok || !["owner", "admin"].includes(access.membership.role ?? "")) {
    throw new Error("Workspace owner or admin required.");
  }
  return access.user.id;
}

export async function replyRpc(input: ReplyRpcInput): Promise<ReplyState> {
  const { data, error } = await supabaseAdmin().rpc("rpc_workspace_reply", input);
  // Do not surface database error details (may include statement parameters).
  if (error) throw new Error("Reply verification could not be completed. The link may be expired, replaced, or a verification limit reached.");
  return data as ReplyState;
}

export async function loadReplySettings(workspaceId: string): Promise<{ editable: boolean; state: ReplyState; unavailable?: boolean }> {
  const access = await requireWorkspaceForApi(workspaceId);
  if (!access.ok) throw new Error("Workspace access required.");
  if (!["owner", "admin"].includes(access.membership.role ?? "")) {
    return { editable: false, state: { active: null, pending: null } };
  }
  try {
    return { editable: true, state: await replyRpc({ p_workspace: workspaceId, p_actor: access.user.id, p_operation: "status" }) };
  } catch {
    return { editable: false, unavailable: true, state: { active: null, pending: null } };
  }
}

export async function sendReplyVerification(workspaceId: string, actorId: string, address: string, resend: boolean) {
  return requestReplyVerification({ workspaceId, actorId, address, resend }, {
    origin: getConfiguredAppUrl(), rpc: replyRpc,
    // Dedicated verification delivery uses the central support From identity.
    // It does not change workspace SMTP or subscription-billing routing.
    send: input => sendEmail({ ...input, category: "support", replyTo: getEmailIdentity("support").replyTo }),
  });
}
