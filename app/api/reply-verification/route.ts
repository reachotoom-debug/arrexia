import { NextResponse } from "next/server";
import { replyRpc } from "@/lib/email/workspaceReply.server";
import { verificationDigest } from "@/lib/email/workspaceReplyVerification";

export async function POST(request: Request) {
  const reply = (ok: boolean) => NextResponse.json({ ok }, { status: ok ? 200 : 400, headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
  try {
    if (!request.headers.get("content-type")?.startsWith("application/json")) return reply(false);
    // Bound body size without logging any bearer material.
    const reader = request.body?.getReader();
    if (!reader) return reply(false);
    let text = "", size = 0;
    const decoder = new TextDecoder();
    while (true) {
      const chunk = await reader.read(); if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > 1024) { await reader.cancel(); return reply(false); }
      text += decoder.decode(chunk.value, { stream: true });
    }
    const payload = JSON.parse(text + decoder.decode());
    // No address, actor or alternate workspace can be edited through confirmation.
    if (!payload || Object.keys(payload).sort().join(",") !== "token,workspace") return reply(false);
    const { workspace, token } = payload;
    if (typeof workspace !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(workspace)
      || typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(token)) return reply(false);
    await replyRpc({ p_workspace: workspace, p_actor: null, p_operation: "confirm", p_token_hash: verificationDigest(token) });
    return reply(true);
  } catch { return reply(false); }
}
