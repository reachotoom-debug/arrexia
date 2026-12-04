"use server";
import { revalidatePath } from "next/cache";
import { replyRpc, requireReplyAdmin, sendReplyVerification } from "@/lib/email/workspaceReply.server";

type Result = { message: string; error?: boolean };
async function operate(workspaceId: string, operation: "request" | "resend" | "cancel", address = ""): Promise<Result> {
  try {
    const actorId = await requireReplyAdmin(workspaceId);
    let message: string;
    let error = false;
    if (operation === "cancel") {
      await replyRpc({ p_workspace: workspaceId, p_actor: actorId, p_operation: "cancel" });
      message = "Pending verification cancelled. Your verified address is unchanged.";
    } else {
      const result = await sendReplyVerification(workspaceId, actorId, address, operation === "resend");
      error = result.delivery !== "sent";
      message = result.delivery === "sent" ? "Verification email submitted. Check the proposed mailbox."
        : "Verification delivery failed or is uncertain. Your verified address is unchanged; wait before resending.";
    }
    revalidatePath(`/${workspaceId}/settings`);
    return { message, error };
  } catch {
    const message = operation === "cancel"
      ? "Pending verification could not be cancelled. Check your permissions and try again."
      : operation === "resend"
        ? "Verification could not be resent. Check your permissions or wait before trying again."
        : "Verification could not be requested. Check your permissions and the address, or wait before trying again.";
    return { message, error: true };
  }
}
export async function requestReplyAddress(workspaceId: string, address: string) { return operate(workspaceId, "request", address); }
export async function resendReplyAddress(workspaceId: string) { return operate(workspaceId, "resend"); }
export async function cancelReplyAddress(workspaceId: string) { return operate(workspaceId, "cancel"); }
