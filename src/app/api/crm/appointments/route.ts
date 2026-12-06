import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getCrmApiToken } from "@/lib/crm-api";
import { tokenMatches, readToken } from "@/lib/blog-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function authorize(req: Request) {
  const configured = await getCrmApiToken();
  if (!configured) {
    return {
      error: NextResponse.json(
        { error: "CRM booking API not configured. Generate a token in the admin back office." },
        { status: 503 },
      ),
    };
  }
  const presented = readToken(req);
  if (!presented || !tokenMatches(presented, configured)) {
    return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  }
  return { ok: true as const };
}

// Connection test: GET with the token returns ok.
export async function GET(req: Request) {
  const auth = await authorize(req);
  if (auth.error) return auth.error;
  return NextResponse.json({
    ok: true,
    service: "directlylisted-crm",
    endpoint: "/api/crm/appointments",
  });
}

/**
 * Book an appointment found in a team mailbox (Andy@directlylisted.com or
 * the Adamson Brothers inbox). Upserts the CRM contact by email, creates the
 * appointment with its day, time and way (video or phone call), and logs the
 * activity. Re-sending the same contact + start time returns the existing
 * booking instead of duplicating it.
 */
export async function POST(req: Request) {
  const auth = await authorize(req);
  if (auth.error) return auth.error;

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const str = (k: string) => (typeof body[k] === "string" ? (body[k] as string).trim() : "");

  const email = str("email").toLowerCase();
  const name = str("name") || email;
  const startsAtRaw = str("startsAt");
  const startsAt = new Date(startsAtRaw);
  const method = str("method").toUpperCase() === "PHONE" ? "PHONE" : "VIDEO";
  if (!email || !email.includes("@")) {
    return NextResponse.json({ error: "email is required" }, { status: 400 });
  }
  if (!startsAtRaw || Number.isNaN(startsAt.getTime())) {
    return NextResponse.json({ error: "startsAt must be an ISO date-time" }, { status: 400 });
  }
  const durationMin = Number(body["durationMin"]) > 0 ? Math.round(Number(body["durationMin"])) : 30;

  const contact = await db.crmContact.upsert({
    where: { email },
    update: {
      phone: str("phone") || undefined,
      company: str("company") || undefined,
    },
    create: {
      name,
      email,
      phone: str("phone") || null,
      company: str("company") || null,
      source: "EMAIL",
      stage: "MEETING_SCHEDULED",
    },
  });

  // Idempotent: the same email re-processed books nothing twice.
  const existing = await db.appointment.findFirst({
    where: { contactId: contact.id, startsAt },
  });
  if (existing) {
    return NextResponse.json({ ok: true, appointmentId: existing.id, duplicate: true });
  }

  const typeLabel = method === "PHONE" ? "Phone Call" : "Video Call";
  const appointment = await db.appointment.create({
    data: {
      contactId: contact.id,
      typeId: "email-intake",
      typeLabel: str("subject") || typeLabel,
      startsAt,
      durationMin,
      method,
      meetingUrl: str("meetingUrl") || null,
      message: str("notes") || null,
      status: "CONFIRMED",
    },
  });
  await db.crmActivity.create({
    data: {
      contactId: contact.id,
      kind: "APPOINTMENT",
      body: `${typeLabel} booked from email${str("mailbox") ? ` (${str("mailbox")})` : ""} for ${startsAt.toLocaleString(
        "en-US",
        { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" },
      )}.`,
    },
  });

  return NextResponse.json({ ok: true, appointmentId: appointment.id, contactId: contact.id });
}
