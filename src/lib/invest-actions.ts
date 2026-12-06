"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db } from "./db";
import { getCurrentUser, getActiveRole } from "./session";
import { isDirectSignConfigured, sendFromTemplate } from "./directsign";
import { allowedPaymentMethods, chargeCardWith, resolveInvestmentBraintree } from "./payments";

export async function startInvestment(formData: FormData) {
  const user = await getCurrentUser();
  const active = await getActiveRole();
  if (!user || active !== "INVESTOR") redirect("/signin");

  const slug = String(formData.get("slug"));
  const amount = Number(formData.get("amount"));
  const offering = await db.offering.findUnique({ where: { slug } });
  if (!offering || offering.status !== "LIVE") redirect("/offerings");
  if (!amount || amount < offering.minInvestment) {
    redirect(`/portal/invest/${slug}?error=min`);
  }
  if (offering.maxInvestment && amount > offering.maxInvestment) {
    redirect(`/portal/invest/${slug}?error=max`);
  }

  const investment = await db.investment.create({
    data: {
      offeringId: offering.id,
      investorId: user.id,
      amount,
      units: offering.pricePerUnit > 0 ? amount / offering.pricePerUnit : 0,
    },
  });
  redirect(`/portal/investments/${investment.id}`);
}

export async function updateAccreditation(formData: FormData) {
  const user = await getCurrentUser();
  if (!user || !user.investorProfile) redirect("/signin");

  const basis = String(formData.get("basis") ?? "");
  const isAccredited = basis !== "none";
  await db.investorProfile.update({
    where: { userId: user.id },
    data: {
      accreditationBasis: isAccredited ? basis : null,
      accreditationStatus: isAccredited ? "SELF_CERTIFIED" : "NOT_STARTED",
      state: String(formData.get("state") ?? "") || null,
      country: String(formData.get("country") ?? "US"),
    },
  });
  const next = String(formData.get("next") ?? "");
  redirect(next || "/portal");
}

export async function sendInvestmentDocs(formData: FormData) {
  const user = await getCurrentUser();
  if (!user) redirect("/signin");
  const id = String(formData.get("investmentId"));
  const investment = await db.investment.findUnique({
    where: { id },
    include: { offering: { include: { issuer: true } }, agreement: true },
  });
  if (!investment || investment.investorId !== user.id) redirect("/portal");
  if (investment.agreement) redirect(`/portal/investments/${id}`);

  const issuer = investment.offering.issuer;
  const issuerUser = await db.user.findUnique({ where: { id: issuer.userId } });
  // DirectSign emails the signed PDF to the signer, these CCs, and the
  // sending account when the envelope completes.
  const copyRecipients = [
    ...(issuer.directsignEmail || issuerUser?.email
      ? [
          {
            email: issuer.directsignEmail || issuerUser!.email,
            name: issuer.companyName,
          },
        ]
      : []),
    ...(issuer.advisorEmail
      ? [{ email: issuer.advisorEmail, name: "Designated Advisor" }]
      : []),
  ];
  // Without a template the live API has nothing to send; simulation still
  // works so the flow stays testable before templates are assigned.
  if (!investment.offering.directsignTemplateId && (await isDirectSignConfigured())) {
    redirect(`/portal/investments/${id}?error=notemplate`);
  }

  const result = await sendFromTemplate({
    templateId: investment.offering.directsignTemplateId ?? "",
    title: `${investment.offering.name} — Subscription Agreement`,
    signer: { email: user.email, name: `${user.firstName} ${user.lastName}` },
    copyRecipients,
    // Send from the issuer's own DirectSign account when connected, so the
    // charge settles through the issuer's Stripe/Braintree keys.
    apiKey: issuer.directsignApiKey,
    // A retried send returns the first envelope instead of a duplicate.
    idempotencyKey: `invest-${id}`,
    metadata: {
      investmentId: id,
      offeringId: investment.offeringId,
      issuerId: issuer.id,
    },
  });

  await db.$transaction([
    db.agreement.create({
      data: {
        investmentId: id,
        envelopeId: result.envelopeId,
        name: `${investment.offering.name} — Subscription Agreement`,
        status: "OUT_FOR_SIGNATURE",
      },
    }),
    db.investment.update({ where: { id }, data: { status: "DOCS_SENT" } }),
  ]);
  revalidatePath(`/portal/investments/${id}`);
  redirect(`/portal/investments/${id}`);
}

/** Marks docs signed. In production this is driven by the DirectSign webhook;
 * in simulation mode the investor confirms after signing. */
export async function confirmDocsSigned(formData: FormData) {
  const user = await getCurrentUser();
  if (!user) redirect("/signin");
  const id = String(formData.get("investmentId"));
  const investment = await db.investment.findUnique({
    where: { id },
    include: { agreement: true },
  });
  if (!investment || investment.investorId !== user.id || !investment.agreement) {
    redirect("/portal");
  }
  await db.$transaction([
    db.agreement.update({
      where: { investmentId: id },
      data: { status: "SIGNED", signedAt: new Date() },
    }),
    db.investment.update({ where: { id }, data: { status: "DOCS_SIGNED" } }),
  ]);
  revalidatePath(`/portal/investments/${id}`);
  redirect(`/portal/investments/${id}`);
}

export async function payByCard(
  _prev: { error?: string } | undefined,
  formData: FormData,
): Promise<{ error?: string }> {
  const user = await getCurrentUser();
  if (!user) redirect("/signin");
  const id = String(formData.get("investmentId"));
  const nonce = String(formData.get("nonce") ?? "");
  const investment = await db.investment.findUnique({ where: { id } });
  if (!investment || investment.investorId !== user.id) redirect("/portal");
  if (!allowedPaymentMethods(investment.amount).includes("CARD")) {
    return { error: "This amount must be funded by wire or ACH." };
  }

  // Route the charge to the offering's issuer Braintree account (group-level),
  // falling back to platform credentials, then to simulation when unconfigured.
  let txnId = "simulated";
  const resolved = await resolveInvestmentBraintree(id);
  if (resolved) {
    const result = await chargeCardWith(resolved.creds, {
      amount: investment.amount,
      nonce,
      investmentId: id,
    });
    if (!result.ok) return { error: result.error };
    txnId = result.txnId;
  }

  await db.$transaction([
    db.payment.upsert({
      where: { investmentId: id },
      update: { status: "SETTLED", braintreeTxnId: txnId, receivedAt: new Date() },
      create: {
        investmentId: id,
        method: "CARD",
        status: "SETTLED",
        amount: investment.amount,
        braintreeTxnId: txnId,
        receivedAt: new Date(),
      },
    }),
    db.investment.update({
      where: { id },
      data: { status: "FUNDS_RECEIVED", paymentMethod: "CARD" },
    }),
    db.offering.update({
      where: { id: investment.offeringId },
      data: {
        raisedAmount: { increment: investment.amount },
        investorCount: { increment: 1 },
      },
    }),
  ]);
  revalidatePath(`/portal/investments/${id}`);
  redirect(`/portal/investments/${id}`);
}

export async function chooseBankTransfer(formData: FormData) {
  const user = await getCurrentUser();
  if (!user) redirect("/signin");
  const id = String(formData.get("investmentId"));
  const method = String(formData.get("method")) === "ACH" ? "ACH" : "WIRE";
  const investment = await db.investment.findUnique({ where: { id } });
  if (!investment || investment.investorId !== user.id) redirect("/portal");

  const wireReference = `DL-${id.slice(-8).toUpperCase()}`;
  await db.$transaction([
    db.payment.upsert({
      where: { investmentId: id },
      update: { method, wireReference },
      create: {
        investmentId: id,
        method,
        status: "PENDING",
        amount: investment.amount,
        wireReference,
      },
    }),
    db.investment.update({
      where: { id },
      data: { status: "PAYMENT_PENDING", paymentMethod: method },
    }),
  ]);
  revalidatePath(`/portal/investments/${id}`);
  redirect(`/portal/investments/${id}`);
}
