import { z } from "zod";
import { COLLECTION_MESSAGE_ALREADY_PAID_DISCLAIMER } from "@/lib/collections/collectionMessageFormat";

const topics = ["billing_question", "supporting_documents"] as const;

export const disputeTopics = {
  billing_question: {
    label: "Billing question raised",
    sentence: "We can discuss the billing question you raised about this invoice.",
  },
  supporting_documents: {
    label: "Supporting documents requested",
    sentence: "We can discuss the supporting documents you requested for this invoice.",
  },
} satisfies Record<(typeof topics)[number], { label: string; sentence: string }>;

export const approvedDisputeSchema = z.strictObject({
  topic: z.enum(topics),
  confirmed: z.literal(true),
});

export function assembleApprovedDispute(
  validatedMessage: string,
  approved: z.infer<typeof approvedDisputeSchema> | undefined,
) {
  const normalized = validatedMessage.replace(/\s+/g, " ").toLowerCase();
  if (Object.values(disputeTopics).some(({ sentence }) => normalized.includes(sentence.slice(0, -1).toLowerCase()))) {
    return null;
  }
  if (!approved) return validatedMessage;

  const lines = validatedMessage.split("\n");
  const index = lines.findIndex(line => line.trim() === COLLECTION_MESSAGE_ALREADY_PAID_DISCLAIMER);
  if (index < 0) return null;
  lines.splice(index, 0, disputeTopics[approved.topic].sentence, "");
  return lines.join("\n");
}
