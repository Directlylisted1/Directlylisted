// Self-check: deal stage-move validation. Run: npx tsx scripts/checks/crm-stage-move.ts
import assert from "node:assert/strict";
import { DEAL_STAGES, isDealStage } from "../../src/lib/crm-types";

for (const stage of DEAL_STAGES) {
  assert.ok(isDealStage(stage), `${stage} must be accepted`);
}
for (const bad of ["", "NEW", "won", "DELETED; DROP TABLE", "QUALIFIED "]) {
  assert.ok(!isDealStage(bad), `"${bad}" must be rejected`);
}
assert.deepEqual(
  [...DEAL_STAGES],
  ["LEAD", "QUALIFIED", "PROPOSAL", "WON", "LOST"],
  "board order drives the kanban arrows",
);
console.log("crm-stage-move check PASSED");
