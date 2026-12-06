/**
 * Self-check for /api/directsign/webhook (Standard Webhooks verification +
 * idempotent agreement updates). Seeds a test agreement, starts a dev server
 * on a spare port, and asserts:
 *   1. bad signature -> 401
 *   2. good signature -> agreement SIGNED, charge stored, investment DOCS_SIGNED
 *   3. re-delivery of the same event changes nothing
 * Run: node scripts/checks/directsign-webhook.mjs
 */
import { createHmac, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";

// Load DATABASE_URL from .env the way Next/Prisma CLI would.
for (const line of readFileSync(new URL("../../.env", import.meta.url), "utf8").split(/\r?\n/)) {
  const m = line.match(/^([A-Z_]+)\s*=\s*"?([^"]*)"?\s*$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
}

const PORT = 4879;
const URL_BASE = `http://localhost:${PORT}`;
const db = new PrismaClient();
const secret = `whsec_${randomBytes(32).toString("base64")}`;
const envelopeId = `env_check_${randomBytes(4).toString("hex")}`;

function sign(body, id, timestamp) {
  const key = Buffer.from(secret.slice(6), "base64");
  const digest = createHmac("sha256", key)
    .update(`${id}.${timestamp}.${body}`)
    .digest("base64");
  return `v1,${digest}`;
}

async function deliver(body, { badSignature = false } = {}) {
  const id = `msg_${randomBytes(4).toString("hex")}`;
  const timestamp = Math.floor(Date.now() / 1000);
  return fetch(`${URL_BASE}/api/directsign/webhook`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "webhook-id": id,
      "webhook-timestamp": String(timestamp),
      "webhook-signature": badSignature ? "v1,AAAA" : sign(body, id, timestamp),
    },
    body,
  });
}

let server;
let issuerUserId;
let investorUserId;
try {
  // --- seed ---------------------------------------------------------------
  await db.siteSetting.upsert({
    where: { key: "directsign_webhook_secret" },
    update: { value: secret },
    create: { key: "directsign_webhook_secret", value: secret },
  });
  const issuerUser = await db.user.create({
    data: {
      email: `check-issuer-${envelopeId}@example.com`,
      passwordHash: "x",
      firstName: "Check",
      lastName: "Issuer",
      role: "ISSUER",
      issuerProfile: { create: { companyName: "Check Co" } },
    },
    include: { issuerProfile: true },
  });
  issuerUserId = issuerUser.id;
  const investor = await db.user.create({
    data: {
      email: `check-investor-${envelopeId}@example.com`,
      passwordHash: "x",
      firstName: "Check",
      lastName: "Investor",
      investments: {
        create: {
          amount: 1000,
          status: "DOCS_SENT",
          offering: {
            create: {
              issuerId: issuerUser.issuerProfile.id,
              type: "REG_D_506C",
              name: "Check Offering",
              slug: `check-${envelopeId}`,
            },
          },
          agreement: {
            create: {
              envelopeId,
              name: "Check Agreement",
              status: "OUT_FOR_SIGNATURE",
            },
          },
        },
      },
    },
    include: { investments: true },
  });
  investorUserId = investor.id;
  const investmentId = investor.investments[0].id;

  // --- start server -------------------------------------------------------
  server = spawn("npx", ["next", "dev", "-p", String(PORT)], {
    cwd: fileURLToPath(new URL("../..", import.meta.url)),
    shell: true,
    stdio: "ignore",
  });
  let up = false;
  for (let i = 0; i < 60 && !up; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    up = await fetch(URL_BASE).then((r) => r.ok || r.status < 500).catch(() => false);
  }
  assert.ok(up, "dev server did not start");

  const body = JSON.stringify({
    type: "envelope.completed",
    timestamp: new Date().toISOString(),
    data: {
      envelope: {
        id: envelopeId,
        title: "Check Agreement",
        payments: [{ amountCents: 123456, status: "paid" }],
      },
    },
  });

  // 1. bad signature -> 401
  const bad = await deliver(body, { badSignature: true });
  assert.equal(bad.status, 401, "bad signature should be rejected");

  // 2. good signature updates once
  const ok = await deliver(body);
  assert.equal(ok.status, 200, "good signature should be accepted");
  const after = await db.agreement.findUniqueOrThrow({
    where: { envelopeId },
    include: { investment: true },
  });
  assert.equal(after.status, "SIGNED");
  assert.equal(after.chargeAmountCents, 123456);
  assert.equal(after.investment.status, "DOCS_SIGNED");
  assert.ok(after.signedAt, "signedAt set");

  // 3. re-delivery changes nothing
  const again = await deliver(body);
  assert.equal(again.status, 200);
  const after2 = await db.agreement.findUniqueOrThrow({ where: { envelopeId } });
  assert.equal(after2.updatedAt.getTime(), after.updatedAt.getTime(), "re-delivery must be a no-op");

  console.log("directsign-webhook check PASSED (401 on bad signature, one update, idempotent re-delivery)");
  void investmentId;
} finally {
  if (server) {
    // next dev spawns children on Windows; kill the whole tree.
    spawn("taskkill", ["/pid", String(server.pid), "/T", "/F"], { shell: true });
  }
  await db.siteSetting.deleteMany({ where: { key: "directsign_webhook_secret", value: secret } });
  if (investorUserId) await db.user.delete({ where: { id: investorUserId } }).catch(() => {});
  if (issuerUserId) await db.user.delete({ where: { id: issuerUserId } }).catch(() => {});
  await db.$disconnect();
}
