"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db } from "./db";
import { getCurrentUser } from "./session";
import { getEnvelope } from "./directsign";
import { SMTP_KEYS, sendTestEmail } from "./mailer";
import { BLOG_API_TOKEN_KEY } from "./blog-api";
import { CRM_API_TOKEN_KEY } from "./crm-api";
import crypto from "crypto";

async function requireAdmin() {
  const user = await getCurrentUser();
  if (!user || user.role !== "ADMIN") redirect("/signin?next=/admin/integrations");
  return user;
}

/** Save (or rotate) the DirectSign API connection. */
export async function saveDirectSignConfig(formData: FormData) {
  await requireAdmin();
  const baseUrl = String(formData.get("baseUrl") ?? "").trim();
  const key = String(formData.get("apiKey") ?? "").trim();
  const webhookSecret = String(formData.get("webhookSecret") ?? "").trim();

  const upsert = (k: string, v: string) =>
    db.siteSetting.upsert({ where: { key: k }, update: { value: v }, create: { key: k, value: v } });

  if (baseUrl) await upsert("directsign_base_url", baseUrl);
  // Only overwrite secrets when a new value is supplied (keeps them on blank submit).
  if (key) await upsert("directsign_api_key", key);
  if (webhookSecret) await upsert("directsign_webhook_secret", webhookSecret);

  revalidatePath("/admin/integrations");
  redirect("/admin/integrations?saved=directsign");
}

/** Disconnect DirectSign (back to simulation / env fallback). */
export async function disconnectDirectSign() {
  await requireAdmin();
  await db.siteSetting.deleteMany({
    where: {
      key: {
        in: [
          "directsign_base_url",
          "directsign_api_key",
          "directsign_webhook_secret",
        ],
      },
    },
  });
  revalidatePath("/admin/integrations");
}

/**
 * Save (or rotate) the outgoing email (SMTP) connection — e.g. a GoDaddy /
 * Microsoft 365 mailbox. Credentials live in the database, entered here by an
 * admin; the password is never stored in source code. The password is only
 * overwritten when a new value is supplied, so other edits don't wipe it.
 */
export async function saveSmtpConfig(formData: FormData) {
  await requireAdmin();
  const upsert = (k: string, v: string) =>
    db.siteSetting.upsert({ where: { key: k }, update: { value: v }, create: { key: k, value: v } });

  const host = String(formData.get("smtp_host") ?? "").trim();
  const port = String(formData.get("smtp_port") ?? "").trim();
  const secure = String(formData.get("smtp_secure") ?? "") === "true" ? "true" : "false";
  const user = String(formData.get("smtp_user") ?? "").trim();
  const pass = String(formData.get("smtp_pass") ?? "").trim();
  const from = String(formData.get("mail_from") ?? "").trim();
  const notify = String(formData.get("notify_email") ?? "").trim();
  const notify2 = String(formData.get("notify_email_2") ?? "").trim();

  if (host) await upsert("smtp_host", host);
  if (port) await upsert("smtp_port", port);
  await upsert("smtp_secure", secure);
  if (user) await upsert("smtp_user", user);
  if (pass) await upsert("smtp_pass", pass); // only overwrite when provided
  if (from) await upsert("mail_from", from);
  if (notify) await upsert("notify_email", notify);
  if (notify2) await upsert("notify_email_2", notify2);

  revalidatePath("/admin/integrations");
  redirect("/admin/integrations?saved=smtp");
}

/** Disconnect SMTP (back to env fallback / no-send). Keeps the notify inboxes. */
export async function disconnectSmtp() {
  await requireAdmin();
  await db.siteSetting.deleteMany({
    where: { key: { in: SMTP_KEYS.filter((k) => k !== "notify_email" && k !== "notify_email_2") } },
  });
  revalidatePath("/admin/integrations");
}

/** Send a real test email to the configured notify address. */
export async function sendSmtpTest() {
  await requireAdmin();
  const result = await sendTestEmail();
  revalidatePath("/admin/integrations");
  if (result.sent) {
    redirect(`/admin/integrations?test=ok&to=${encodeURIComponent(result.to)}`);
  }
  redirect(`/admin/integrations?test=fail&msg=${encodeURIComponent(result.error ?? "send failed")}`);
}

/** Generate (or rotate) the blog-publishing API token used by external SEO
 * tools like RankChat to POST articles to /api/blog/ingest. */
export async function generateBlogApiToken() {
  await requireAdmin();
  const token = `dlk_${crypto.randomBytes(24).toString("hex")}`;
  await db.siteSetting.upsert({
    where: { key: BLOG_API_TOKEN_KEY },
    update: { value: token },
    create: { key: BLOG_API_TOKEN_KEY, value: token },
  });
  revalidatePath("/admin/integrations");
}

/** Revoke the blog-publishing API token. */
export async function revokeBlogApiToken() {
  await requireAdmin();
  await db.siteSetting.deleteMany({ where: { key: BLOG_API_TOKEN_KEY } });
  revalidatePath("/admin/integrations");
}

/** Generate (or rotate) the CRM booking API token used by the inbox agent
 * that turns appointment emails into CRM bookings. */
export async function generateCrmApiToken() {
  await requireAdmin();
  const token = `dlc_${crypto.randomBytes(24).toString("hex")}`;
  await db.siteSetting.upsert({
    where: { key: CRM_API_TOKEN_KEY },
    update: { value: token },
    create: { key: CRM_API_TOKEN_KEY, value: token },
  });
  revalidatePath("/admin/integrations");
}

/** Revoke the CRM booking API token. */
export async function revokeCrmApiToken() {
  await requireAdmin();
  await db.siteSetting.deleteMany({ where: { key: CRM_API_TOKEN_KEY } });
  revalidatePath("/admin/integrations");
}

/** Pull the latest status of one agreement from DirectSign and store it. */
export async function refreshAgreement(formData: FormData) {
  await requireAdmin();
  const agreementId = String(formData.get("agreementId"));
  const agreement = await db.agreement.findUnique({
    where: { id: agreementId },
    include: {
      investment: {
        include: { offering: { include: { issuer: { select: { directsignApiKey: true } } } } },
      },
    },
  });
  // Legacy Acrobat-only rows have no envelope to ask about.
  if (!agreement?.envelopeId) return;

  try {
    const envelope = await getEnvelope(
      agreement.envelopeId,
      agreement.investment.offering.issuer.directsignApiKey,
    );
    const signed = envelope.status === "completed";
    await db.agreement.update({
      where: { id: agreementId },
      data: {
        status: signed ? "SIGNED" : "OUT_FOR_SIGNATURE",
        signedAt: signed ? (agreement.signedAt ?? new Date()) : agreement.signedAt,
        ...(envelope.payment
          ? { chargeAmountCents: envelope.payment.amountCents }
          : {}),
      },
    });
    if (signed) {
      await db.investment.update({
        where: { id: agreement.investmentId },
        data: { status: "DOCS_SIGNED" },
      }).catch(() => {});
    }
  } catch {
    // Leave status unchanged on API error.
  }
  revalidatePath("/admin/integrations");
}
