/**
 * DirectSign webhook receiver (Standard Webhooks format).
 *
 * DirectSign signs each delivery with headers:
 *   webhook-id:        the delivery's id, the same on every retry
 *   webhook-timestamp: seconds since 1970
 *   webhook-signature: "v1," + base64(HMAC-SHA256(secret, id.timestamp.body))
 * The secret is "whsec_" + base64 of 32 bytes; the HMAC key is those bytes.
 */
import { createHmac, timingSafeEqual } from "crypto";
import { db } from "@/lib/db";
import { getDirectSignConfig } from "@/lib/directsign";
import { notifyAdmin } from "@/lib/mailer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TOLERANCE_SECONDS = 5 * 60;

function verifySignature(
  secret: string,
  input: { body: string; id: string; timestamp: number; signatureHeader: string },
): boolean {
  if (Math.abs(Math.floor(Date.now() / 1000) - input.timestamp) > TOLERANCE_SECONDS) {
    return false;
  }
  const keyBytes = Buffer.from(
    secret.startsWith("whsec_") ? secret.slice(6) : secret,
    "base64",
  );
  const digest = createHmac("sha256", keyBytes)
    .update(`${input.id}.${String(input.timestamp)}.${input.body}`)
    .digest("base64");
  const expected = Buffer.from(`v1,${digest}`);
  return input.signatureHeader.split(" ").some((candidate) => {
    const presented = Buffer.from(candidate);
    return presented.length === expected.length && timingSafeEqual(presented, expected);
  });
}

// The DirectSign events this platform acts on, and the Agreement status each sets.
const TARGET_STATUS: Record<string, "SIGNED" | "CANCELLED"> = {
  "envelope.completed": "SIGNED",
  "envelope.declined": "CANCELLED",
  "envelope.voided": "CANCELLED",
};

export async function POST(req: Request) {
  const { webhookSecret } = await getDirectSignConfig();
  if (!webhookSecret) {
    return new Response("webhook secret not configured", { status: 503 });
  }

  const body = await req.text();
  const id = req.headers.get("webhook-id") ?? "";
  const timestamp = Number(req.headers.get("webhook-timestamp") ?? "");
  const signatureHeader = req.headers.get("webhook-signature") ?? "";
  if (
    !id ||
    !Number.isFinite(timestamp) ||
    !signatureHeader ||
    !verifySignature(webhookSecret, { body, id, timestamp, signatureHeader })
  ) {
    return new Response("invalid signature", { status: 401 });
  }

  let event: {
    type?: string;
    data?: {
      envelope?: {
        id?: string;
        title?: string;
        payments?: { amountCents?: number; status?: string }[];
      };
      reason?: string;
    };
  };
  try {
    event = JSON.parse(body);
  } catch {
    return new Response("invalid JSON", { status: 400 });
  }

  const envelopeId = event.data?.envelope?.id;
  const target = TARGET_STATUS[event.type ?? ""];
  if (!envelopeId || !target) return Response.json({ received: true });

  const agreement = await db.agreement.findUnique({
    where: { envelopeId },
    include: { investment: true },
  });
  if (!agreement) return Response.json({ received: true });

  // Idempotent: a re-delivered event changes nothing.
  if (agreement.status === target) return Response.json({ received: true });

  // Only money actually collected counts as the charge.
  const charge = event.data?.envelope?.payments?.find((p) => p.status === "paid")
    ?.amountCents;
  await db.$transaction([
    db.agreement.update({
      where: { id: agreement.id },
      data: {
        status: target,
        ...(target === "SIGNED" ? { signedAt: agreement.signedAt ?? new Date() } : {}),
        ...(typeof charge === "number" ? { chargeAmountCents: charge } : {}),
      },
    }),
    // Move the investment forward only from the signing steps, never back.
    ...(target === "SIGNED" &&
    ["STARTED", "DOCS_SENT"].includes(agreement.investment.status)
      ? [
          db.investment.update({
            where: { id: agreement.investmentId },
            data: { status: "DOCS_SIGNED" },
          }),
        ]
      : []),
  ]);

  const title = event.data?.envelope?.title ?? agreement.name;
  await notifyAdmin(
    `DirectSign: ${event.type} — ${title}`,
    [
      `Envelope ${envelopeId} is now ${target === "SIGNED" ? "signed" : "cancelled"}.`,
      event.data?.reason ? `Reason: ${event.data.reason}` : null,
      typeof charge === "number"
        ? `Charge: $${(charge / 100).toFixed(2)}`
        : null,
      "",
      "— View in the admin back office: /admin/integrations",
    ]
      .filter((l) => l !== null)
      .join("\n"),
  );

  return Response.json({ received: true });
}
