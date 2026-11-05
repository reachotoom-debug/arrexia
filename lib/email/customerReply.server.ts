import "server-only";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { getEmailIdentity } from "@/lib/email/identityConfig";
import { validatePlainEmailAddress } from "@/lib/email/emailValidation";

/** Call only after loading/authorizing the invoice in its workspace. No cache:
 * future, unattempted messages use the active destination at preparation time. */
export async function resolveCustomerReplyTo(
  workspaceId: string,
  category: "invoice" | "reminder",
  admin: Pick<ReturnType<typeof supabaseAdmin>, "rpc"> = supabaseAdmin()
): Promise<string> {
  const unavailable = () => new Error("Customer reply routing is unavailable. Try again later.");
  try {
    if (!/^[0-9a-f-]{36}$/i.test(workspaceId)) throw unavailable();
    const { data, error } = await admin.rpc("rpc_customer_reply_address", { p_workspace: workspaceId });
    if (error || !data || data.workspace_id !== workspaceId) throw unavailable();
    if (data.address === null) return getEmailIdentity(category).replyTo;
    if (typeof data.address !== "string" || !validatePlainEmailAddress(data.address)) throw unavailable();
    return data.address;
  } catch {
    // Never log provider/SQL errors, addresses or request parameters here.
    throw unavailable();
  }
}
