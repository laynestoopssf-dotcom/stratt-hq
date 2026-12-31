// Phase 3H: auto-scheduled follow-ups + cancellation. Runs the real sender, cron drain, and drawer actions
// against an in-memory Supabase, with the Make.com relay stubbed so live sends count toward the warmup cap.
import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";
import { drainDecision, followupControls, queueKind, resumeSchedule } from "@/lib/centravity/followups";
import { cancelScheduledFollowups, drainOutreachQueue, manageFollowups, sendOutreachStep } from "@/lib/centravity/sender";
import { nextWeekdayWindow, stepDueAt, windowOnOrAfter } from "@/lib/centravity/sequence";
import type { Tables } from "@/types/database";
import { fakeSupabase } from "./fake-supabase";

type Db = ReturnType<typeof fakeSupabase>;
type Admin = Parameters<typeof sendOutreachStep>[0];
type Row = Tables<"outreach_emails">;
type DealRow = { id: string; stage: string; metadata: { followups?: { state: string } } };

process.env.MAKE_CENTRAVITY_OUTREACH_WEBHOOK_URL = "http://localhost:3199/outreach";
process.env.STRATT_WEBHOOK_SECRET = "test-secret";
delete process.env.RESEND_API_KEY;

let deliveries = 0;
globalThis.fetch = (async () => {
  deliveries++;
  return new Response(JSON.stringify({ message_id: `msg-${deliveries}` }), { status: 200 });
}) as typeof fetch;

const DAY = 86_400_000;
const at = (iso: string | Date) => new Date(iso);

function seed(db: Db) {
  const dealId = crypto.randomUUID();
  const taskId = crypto.randomUUID();
  db.tables.pipeline_deals.push({
    id: dealId,
    workspace_id: "centravity",
    track: "saas_pipeline",
    stage: "enriched",
    entity_name: "Summit Ridge Insurance Group",
    metadata: { email: "marcus@summitridge.example", contact: "Marcus Hale" },
    value_cents: 0,
  });
  db.tables.task_queue.push({
    id: taskId,
    workspace_id: "centravity",
    skill_name: "cold_demo_outreach",
    deal_id: dealId,
    status: "awaiting_layne",
    critic_passed: true,
    draft_payload: {},
    updated_at: "2020-01-01T00:00:00.000Z",
  });
  for (const step of [1, 2, 3]) {
    db.tables.outreach_emails.push({
      id: crypto.randomUUID(),
      deal_id: dealId,
      task_id: taskId,
      step_number: step,
      status: "draft",
      to_email: "marcus@summitridge.example",
      to_name: "Marcus Hale",
      agency_name: "Summit Ridge Insurance Group",
      subject: `Step ${step} subject`,
      body_text: `Marcus,\n\nStep ${step} body.\n\nLayne Stoops | Centravity HQ`,
      scheduled_for: null,
      sent_at: null,
      resend_id: null,
      error_note: null,
      updated_at: "2021-01-01T00:00:00.000Z",
    });
  }
  return { dealId, taskId };
}

const rows = (db: Db, dealId: string) =>
  (db.tables.outreach_emails as unknown as Row[]).filter((row) => row.deal_id === dealId).sort((a, b) => a.step_number - b.step_number);
const step = (db: Db, dealId: string, n: number) => rows(db, dealId).find((row) => row.step_number === n)!;
const deal = (db: Db, dealId: string) => (db.tables.pipeline_deals as unknown as DealRow[]).find((row) => row.id === dealId)!;
const due = (row: Row) => new Date(row.scheduled_for!);

/** Fills today's warmup cap with a live send from another prospect. */
function fillCap(db: Db) {
  db.tables.outreach_emails.push({
    id: crypto.randomUUID(),
    deal_id: crypto.randomUUID(),
    step_number: 1,
    status: "sent",
    sent_at: new Date().toISOString(),
    resend_id: "make:other",
  });
}

let db: Db;
let admin: Admin;
beforeEach(() => {
  db = fakeSupabase();
  admin = db as unknown as Admin;
  process.env.CENTRAVITY_DAILY_SEND_CAP = "20";
});

describe("scenario 1: Step 1 sent with the checkbox off", () => {
  test("Steps 2 and 3 stay manual (ready_to_send) and the cron sends nothing", async () => {
    const { dealId, taskId } = seed(db);
    const result = await sendOutreachStep(admin, { taskId, stepNumber: 1 });
    assert.equal(result.followups, null);
    assert.equal(step(db, dealId, 1).status, "sent");
    for (const n of [2, 3]) {
      assert.equal(step(db, dealId, n).status, "ready_to_send");
      assert.equal(step(db, dealId, n).scheduled_for, null);
    }
    const before = deliveries;
    const drained = await drainOutreachQueue(admin, new Date(Date.now() + 30 * DAY));
    assert.equal(drained.due, 0);
    assert.equal(deliveries, before);
  });
});

describe("scenario 2: Step 1 sent with the checkbox on", () => {
  test("Steps 2 and 3 queue at the +3 / +7 business-day 08:00 PT windows and the cron sends them in order", async () => {
    const { dealId, taskId } = seed(db);
    const result = await sendOutreachStep(admin, { taskId, stepNumber: 1, autoScheduleFollowups: true });
    assert.equal(result.followups, "scheduled");
    const sentAt = step(db, dealId, 1).sent_at as string;
    for (const n of [2, 3] as const) {
      const row = step(db, dealId, n);
      assert.equal(row.status, "queued");
      assert.equal(queueKind(row), "follow_up");
      assert.equal(row.scheduled_for, stepDueAt(sentAt, n)!.toISOString());
    }
    assert.equal(deal(db, dealId).metadata.followups?.state, "scheduled");

    const first = await drainOutreachQueue(admin, due(step(db, dealId, 2)));
    assert.deepEqual([first.due, first.sent], [1, 1]);
    assert.equal(step(db, dealId, 2).status, "sent");
    assert.equal(step(db, dealId, 3).status, "queued");

    const second = await drainOutreachQueue(admin, due(step(db, dealId, 3)));
    assert.deepEqual([second.due, second.sent], [1, 1]);
    assert.equal(step(db, dealId, 3).status, "sent");
  });
});

describe("scenario 3: Step 1 hits the warmup cap with the checkbox on", () => {
  test("follow-ups wait (pending) and schedule from Step 1's real sent_at when the cron sends it", async () => {
    const { dealId, taskId } = seed(db);
    process.env.CENTRAVITY_DAILY_SEND_CAP = "1";
    fillCap(db);
    const queued = await sendOutreachStep(admin, { taskId, stepNumber: 1, autoScheduleFollowups: true });
    assert.equal(queued.queued, true);
    assert.equal(queued.followups, "pending");
    assert.equal(step(db, dealId, 1).status, "queued");
    assert.equal(queueKind(step(db, dealId, 1)), "warmup_cap");
    assert.deepEqual([step(db, dealId, 2).status, step(db, dealId, 3).status], ["draft", "draft"]);
    assert.equal(deal(db, dealId).metadata.followups?.state, "pending");

    process.env.CENTRAVITY_DAILY_SEND_CAP = "20";
    const drained = await drainOutreachQueue(admin, due(step(db, dealId, 1)));
    assert.equal(drained.sent, 1);
    const sentAt = step(db, dealId, 1).sent_at as string;
    for (const n of [2, 3] as const) {
      assert.equal(step(db, dealId, n).status, "queued");
      assert.equal(step(db, dealId, n).scheduled_for, stepDueAt(sentAt, n)!.toISOString());
    }
    assert.equal(deal(db, dealId).metadata.followups?.state, "scheduled");
  });
});

describe("scenario 4: cancellation", () => {
  test("a Cal.com booking / stage move cancels scheduled follow-ups before the cron reaches them", async () => {
    const { dealId, taskId } = seed(db);
    await sendOutreachStep(admin, { taskId, stepNumber: 1, autoScheduleFollowups: true });
    deal(db, dealId).stage = "demo_booked";
    const suppressed = await cancelScheduledFollowups(admin, dealId, "Demo booked via Cal.com (BOOKING_CREATED).");
    assert.deepEqual(suppressed, [2, 3]);
    assert.equal(deal(db, dealId).metadata.followups?.state, "cancelled");
    const before = deliveries;
    const drained = await drainOutreachQueue(admin, new Date(Date.now() + 30 * DAY));
    assert.equal(drained.due, 0);
    assert.equal(deliveries, before);
  });

  test("the cron suppresses a due follow-up whose deal already left cold outreach (replied)", async () => {
    const { dealId, taskId } = seed(db);
    await sendOutreachStep(admin, { taskId, stepNumber: 1, autoScheduleFollowups: true });
    deal(db, dealId).stage = "replied";
    const before = deliveries;
    const drained = await drainOutreachQueue(admin, due(step(db, dealId, 2)));
    assert.equal(drained.suppressed, 1);
    assert.equal(drained.failed.length, 0);
    assert.equal(deliveries, before);
    assert.deepEqual([step(db, dealId, 2).status, step(db, dealId, 3).status], ["suppressed", "suppressed"]);
  });

  test("Pause, Resume, and Cancel from the Deal Drawer", async () => {
    const { dealId, taskId } = seed(db);
    await sendOutreachStep(admin, { taskId, stepNumber: 1, autoScheduleFollowups: true });

    const paused = await manageFollowups(admin, dealId, "pause");
    assert.equal(paused.state, "paused");
    assert.deepEqual([step(db, dealId, 2).status, step(db, dealId, 3).status], ["ready_to_send", "ready_to_send"]);
    assert.equal((await drainOutreachQueue(admin, new Date(Date.now() + 30 * DAY))).due, 0);
    assert.deepEqual(followupControls(rows(db, dealId), "paused", "sequence_active"), {
      pause: false,
      resume: true,
      cancel: true,
      pending: false,
    });

    const now = new Date();
    const resumed = await manageFollowups(admin, dealId, "resume", now);
    assert.equal(resumed.state, "scheduled");
    const [two, three] = [step(db, dealId, 2), step(db, dealId, 3)];
    assert.deepEqual([two.status, three.status], ["queued", "queued"]);
    assert.ok(Date.parse(two.scheduled_for!) >= windowOnOrAfter(now).getTime());
    assert.ok(Date.parse(three.scheduled_for!) > Date.parse(two.scheduled_for!));

    const cancelled = await manageFollowups(admin, dealId, "cancel");
    assert.equal(cancelled.state, "cancelled");
    assert.equal(step(db, dealId, 1).status, "sent");
    assert.deepEqual([step(db, dealId, 2).status, step(db, dealId, 3).status], ["suppressed", "suppressed"]);
  });
});

describe("scenario 5: Step 2 delayed by the warmup cap", () => {
  test("a due Step 3 stays queued and rolls to the next window instead of failing step_out_of_order", async () => {
    const { dealId, taskId } = seed(db);
    await sendOutreachStep(admin, { taskId, stepNumber: 1, autoScheduleFollowups: true });
    const step3Due = due(step(db, dealId, 3));
    step(db, dealId, 2).scheduled_for = new Date(step3Due.getTime() + 2 * DAY).toISOString();

    const drained = await drainOutreachQueue(admin, step3Due);
    assert.deepEqual([drained.due, drained.deferred, drained.sent, drained.failed.length], [1, 1, 0, 0]);
    assert.equal(step(db, dealId, 3).status, "queued");
    assert.equal(step(db, dealId, 3).scheduled_for, nextWeekdayWindow(step3Due).toISOString());
  });
});

describe("pure rules", () => {
  test("+3 / +7 business-day windows at 08:00 Pacific, across a weekend and DST", () => {
    const fridayEvening = "2027-01-09T01:00:00.000Z"; // Fri Jan 8, 5:00 PM PST
    assert.equal(stepDueAt(fridayEvening, 2)!.toISOString(), "2027-01-13T16:00:00.000Z"); // Wed 8:00 AM PST
    assert.equal(stepDueAt(fridayEvening, 3)!.toISOString(), "2027-01-19T16:00:00.000Z"); // Tue 8:00 AM PST
    assert.equal(stepDueAt("2027-03-12T18:00:00.000Z", 2)!.toISOString(), "2027-03-17T15:00:00.000Z"); // Wed 8:00 AM PDT
  });

  test("a step whose predecessor went out this morning waits a window", () => {
    const now = at("2027-01-13T17:00:00.000Z"); // Wed 9:00 AM PST
    const decision = drainDecision(
      { step_number: 3, status: "queued", sent_at: null, scheduled_for: now.toISOString(), error_note: null },
      [{ step_number: 2, status: "sent", sent_at: "2027-01-13T16:05:00.000Z", scheduled_for: null, error_note: null }],
      "sequence_active",
      now,
    );
    assert.equal(decision.action, "defer");
    assert.equal(drainDecision({ step_number: 2, status: "queued", sent_at: null, scheduled_for: null, error_note: null }, [], "closed_lost").action, "suppress");
    assert.equal(drainDecision({ step_number: 1, status: "queued", sent_at: null, scheduled_for: null, error_note: null }, [], null).action, "suppress");
  });

  test("resume never puts Steps 2 and 3 on the same morning", () => {
    const now = at("2027-02-03T20:00:00.000Z"); // Wed noon PST, long after the original windows
    const plan = resumeSchedule(
      "2027-01-04T17:00:00.000Z",
      [
        { step_number: 2, status: "ready_to_send", sent_at: null, scheduled_for: null, error_note: null },
        { step_number: 3, status: "ready_to_send", sent_at: null, scheduled_for: null, error_note: null },
      ],
      now,
    );
    assert.deepEqual(plan, [
      { step: 2, scheduled_for: "2027-02-04T16:00:00.000Z" },
      { step: 3, scheduled_for: "2027-02-05T16:00:00.000Z" },
    ]);
  });

  test("drawer controls hide on closed stages", () => {
    const queued = [
      { step_number: 1, status: "sent", sent_at: "x", scheduled_for: null, error_note: null },
      { step_number: 2, status: "queued", sent_at: null, scheduled_for: "y", error_note: "Scheduled follow-up: ..." },
    ];
    assert.deepEqual(followupControls(queued, "scheduled", "sequence_active"), { pause: true, resume: false, cancel: true, pending: false });
    assert.deepEqual(followupControls(queued, "scheduled", "closed_lost"), { pause: false, resume: false, cancel: false, pending: false });
  });
});
