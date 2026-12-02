import { normalizePhone } from "@/lib/import/normalize";
import { resolveCountryPhoneMetadata } from "@/lib/whatsapp/resolveCountryPhoneMetadata";

/**
 * V1 client contact presentation contract (no schema change):
 * - Phone → clients.whatsapp
 * - WhatsApp → clients.whatsapp_phone
 * - WhatsApp actions → clients.whatsapp_phone ONLY
 */

export type ClientContactFields = {
  whatsapp?: string | null;
  whatsapp_phone?: string | null;
};

export function getClientPhone(client: ClientContactFields | null | undefined): string | null {
  const value = client?.whatsapp?.trim();
  return value || null;
}

export function getClientWhatsApp(client: ClientContactFields | null | undefined): string | null {
  const value = client?.whatsapp_phone?.trim();
  return value || null;
}

/** Restore the international prefix on display when the stored digits match the client's dial code. */
export function formatClientContactForDisplay(
  value: string | null,
  country: string | null | undefined
): string | null {
  if (!value) return null;
  if (!/^\+?[\d\s().-]+$/.test(value)) return value;
  const normalized = normalizePhone(value);
  if (!normalized) return value;
  if (normalized.startsWith("+")) return normalized;
  const meta = resolveCountryPhoneMetadata(country);
  if (meta && normalized.startsWith(meta.dialCode) && normalized.length >= 8 && normalized.length <= 15) {
    return `+${normalized}`;
  }
  return value;
}

/** Explicit WhatsApp destination for click-to-chat actions (no Phone fallback). */
export function resolveClientWhatsAppPhone(
  whatsappPhone: string | null | undefined
): string | null {
  const value = whatsappPhone?.trim();
  return value || null;
}
