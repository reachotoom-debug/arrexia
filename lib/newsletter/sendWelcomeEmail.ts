import { renderNewsletterWelcomeEmail } from "@/lib/email/templates";
import { sendEmail } from "@/lib/email/sendEmail";
import { getEmailIdentity } from "@/lib/email/identities";
import { NEWSLETTER_WELCOME_SUBJECT } from "@/lib/newsletter/constants";

export async function sendNewsletterWelcomeEmail(to: string): Promise<void> {
  const { html, text } = renderNewsletterWelcomeEmail();

  const result = await sendEmail({
    category: "newsletter",
    to,
    subject: NEWSLETTER_WELCOME_SUBJECT,
    html,
    text,
    replyTo: getEmailIdentity("newsletter").replyTo,
  });

  if (!result.success) {
    console.error("[newsletter] welcome email failed:", result.error);
  }
}
