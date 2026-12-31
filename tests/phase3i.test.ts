// Phase 3I: duplicate-lead handling for manual entry, and the Make.com Gmail reply & bounce auto-stopper.
import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";
import { bouncedRecipients, classifyInbound, freshText, parseAddress } from "@/lib/centravity/inbound";
import { ingestLeads } from "@/lib/centravity/leads";
import { applyInboundEmail, inboundStage } from "@/lib/centravity/replies";
import { OPT_OUT_LINE } from "@/lib/centravity/sequence";
import { leadSchema, outreachReplySchema, type LeadPayload } from "@/lib/schemas/webhooks";
import { fakeSupabase } from "./fake-supabase";

type Db = ReturnType<typeof fakeSupabase>;
type Admin = Parameters<typeof ingestLeads>[0];
type Deal = { id: string; stage: string; external_ref: string | null; entity_name: string; metadata: Record<string, unknown> };
type Step = { step_number: number; status: string; error_note: string | null; scheduled_for: string | null };

delete process.env.CENTRAVITY_OUTREACH_FROM;

let db: Db;
const admin = () => db as unknown as Admin;
const deals = () => db.tables.pipeline_deals as Deal[];
const lead = (fields: Partial<LeadPayload> & { contact_email: string }) =>
  leadSchema.parse({ agency_name: "Test Agency", contact_name: "Layne", auto_draft: false, ...fields });

function seedDeal(email: string, fields: Partial<Deal> = {}) {
  const deal = {
    id: crypto.randomUUID(),
    workspace_id: "centravity",
    track: "saas_pipeline",
    stage: "sequence_active",
    external_ref: `lead:${email}`,
    entity_name: "Summit State Farm Insurance",
    value_cents: 0,
    metadata: { email, contact: "Derek Cole" },
    ...fields,
  };
  db.tables.pipeline_deals.push(deal);
  return deal;
}

function seedSequence(dealId: string) {
  db.tables.outreach_emails.push(
    { id: crypto.randomUUID(), deal_id: dealId, step_number: 1, status: "sent", scheduled_for: null, error_note: null },
    { id: crypto.randomUUID(), deal_id: dealId, step_number: 2, status: "queued", scheduled_for: "2027-01-05T16:00:00.000Z", error_note: "Scheduled follow-up" },
    { id: crypto.randomUUID(), deal_id: dealId, step_number: 3, status: "queued", scheduled_for: "2027-01-11T16:00:00.000Z", error_note: "Scheduled follow-up" },
  );
}

const steps = (dealId: string) => (db.tables.outreach_emails as (Step & { deal_id: string })[]).filter((row) => row.deal_id === dealId);
const deal = (id: string) => deals().find((row) => row.id === id)!;

beforeEach(() => {
  db = fakeSupabase();
});

describe("manual lead dedupe", () => {
  test("Gmail +tag aliases are distinct addresses (only case is normalized)", () => {
    const one = lead({ contact_email: "LPStoops83+Test1@gmail.com" });
    const two = lead({ contact_email: "lpstoops83+test2@gmail.com" });
    assert.equal(one.contact_email, "lpstoops83+test1@gmail.com");
    assert.notEqual(one.contact_email, two.contact_email);
  });

  test("a different +tag alias creates its own card even though the base inbox has one", async () => {
    seedDeal("lpstoops83+test2@gmail.com");
    seedDeal("lpstoops83@gmail.com", { entity_name: "Vance State Farm Agency" });
    const { results } = await ingestLeads(admin(), [lead({ contact_email: "lpstoops83+test1@gmail.com" })], "manual_ui", "report");
    assert.equal(results[0].deal_created, true);
    assert.equal(results[0].deduped, undefined);
    assert.equal(deals().length, 3);
  });

  test("no dedupe across a shared carrier domain", async () => {
    seedDeal("marcus.vance.abcd@statefarm.com", { metadata: { email: "marcus.vance.abcd@statefarm.com", website_url: "https://www.statefarm.com/agent/us/wa/spokane/marcus-vance" } });
    const { results } = await ingestLeads(
      admin(),
      [lead({ contact_email: "dana.whit.wxyz@statefarm.com", website_url: "https://www.statefarm.com/agent/us/id/boise/dana-whitfield" })],
      "manual_ui",
      "report",
    );
    assert.equal(results[0].deal_created, true);
    assert.equal(deals().length, 2);
  });

  test("exact email on manual entry reports the existing card and writes nothing", async () => {
    const existing = seedDeal("lpstoops83+test2@gmail.com");
    const before = structuredClone(existing.metadata);
    const { results } = await ingestLeads(admin(), [lead({ contact_email: "lpstoops83+test2@gmail.com", contact_name: "Someone Else" })], "manual_ui", "report");
    assert.equal(results[0].deduped, true);
    assert.equal(results[0].deal_created, false);
    assert.deepEqual(results[0].existing, { deal_id: existing.id, title: "Summit State Farm Insurance", contact_name: "Derek Cole", stage: "sequence_active" });
    assert.equal(deals().length, 1);
    assert.deepEqual(deal(existing.id).metadata, before);
  });

  test("allow_duplicate_email inserts a separate test card with its own ref", async () => {
    const existing = seedDeal("lpstoops83+test2@gmail.com");
    const { results } = await ingestLeads(admin(), [lead({ contact_email: "lpstoops83+test2@gmail.com", agency_name: "Inbox Test Agency" })], "manual_ui", "allow");
    assert.equal(results[0].deal_created, true);
    assert.equal(results[0].stage, "enriched");
    const created = deal(results[0].deal_id);
    assert.notEqual(created.id, existing.id);
    assert.match(created.external_ref ?? "", /^dup:[0-9a-f]{8}:lpstoops83\+test2@gmail\.com$/);
    assert.equal(created.metadata.duplicate_of, existing.id);
    assert.equal(deal(existing.id).external_ref, "lead:lpstoops83+test2@gmail.com");
  });

  test("automated ingest keeps strict dedupe: refreshes the existing card", async () => {
    const existing = seedDeal("marcus@agency.example");
    const { results } = await ingestLeads(admin(), [lead({ contact_email: "marcus@agency.example", city: "Boise" })]);
    assert.equal(results[0].deal_id, existing.id);
    assert.equal(results[0].deal_created, false);
    assert.equal(results[0].deduped, undefined);
    assert.equal(deal(existing.id).metadata.city, "Boise");
    assert.equal(deals().length, 1);
  });
});

describe("inbound classification", () => {
  test("parses display-name addresses and keeps +tags", () => {
    assert.equal(parseAddress("Marcus Vance <Marcus.Vance.ABCD@StateFarm.com>"), "marcus.vance.abcd@statefarm.com");
    assert.equal(parseAddress("lpstoops83+test2@gmail.com"), "lpstoops83+test2@gmail.com");
    assert.equal(parseAddress("not an address"), null);
  });

  test("human reply, out-of-office, bounce, and opt-out", () => {
    const from = "Marcus Vance <marcus.vance.abcd@statefarm.com>";
    assert.equal(classifyInbound({ from_email: from, subject: "Re: pacing between statements", snippet: "Hey Layne, Tuesday at 10am works..." }), "reply");
    assert.equal(classifyInbound({ from_email: from, subject: "Re: pacing", headers: { auto_submitted: "auto-replied" } }), "auto_reply");
    assert.equal(classifyInbound({ from_email: from, subject: "Re: pacing", headers: { auto_submitted: "no" }, snippet: "Sounds good" }), "reply");
    assert.equal(classifyInbound({ from_email: from, subject: "Out of Office: Re: pacing", snippet: "I'm away until Monday." }), "auto_reply");
    assert.equal(classifyInbound({ from_email: from, subject: "Re: pacing", headers: { x_autoreply: "yes" } }), "auto_reply");
    assert.equal(classifyInbound({ from_email: "Mail Delivery Subsystem <mailer-daemon@googlemail.com>", subject: "Delivery Status Notification (Failure)" }), "bounce");
    assert.equal(classifyInbound({ from_email: from, subject: "Re: pacing", snippet: "No thanks, we're set." }), "opt_out");
  });

  test("our own quoted opt-out line never reads as the prospect opting out", () => {
    const text_body = `Tuesday at 10 works.\n\nOn Tue, Dec 30, 2026 at 8:00 AM Layne <centravitydemo@gmail.com> wrote:\n> Quick one.\n> ${OPT_OUT_LINE}`;
    assert.equal(classifyInbound({ from_email: "a@b.example", subject: "Re: x", text_body }), "reply");
    assert.equal(freshText({ text_body }), "Tuesday at 10 works.");
    const snippet = `Tuesday works On Tue, Dec 30, 2026 at 8:00 AM Layne wrote: Quick one. If this isn't a fit, just reply "no thanks"`;
    assert.equal(classifyInbound({ from_email: "a@b.example", subject: "Re: x", snippet }), "reply");
  });

  test("bounce recipient extraction prefers the DSN fields", () => {
    const text_body = [
      "** Address not found **",
      "Your message wasn't delivered to dana.whit.wxyz@statefarm.com because the address couldn't be found.",
      "Final-Recipient: rfc822; dana.whit.wxyz@statefarm.com",
      "From: Layne <centravitydemo@gmail.com>",
    ].join("\n");
    assert.deepEqual(bouncedRecipients({ from_email: "mailer-daemon@googlemail.com", text_body }, ["centravitydemo@gmail.com"]), ["dana.whit.wxyz@statefarm.com"]);
  });

  test("Make.com payload: blank fields, null headers, and array header values", () => {
    const parsed = outreachReplySchema.parse({ from_email: "a@b.example", subject: "", snippet: null, headers: { auto_submitted: ["auto-replied"] }, message_id: 123 });
    assert.equal(parsed.subject, undefined);
    assert.equal(parsed.headers?.auto_submitted, "auto-replied");
    assert.equal(parsed.message_id, "123");
    assert.equal(outreachReplySchema.parse({ from_email: "a@b.example", headers: null }).headers, undefined);
  });

  test("stage rules never pull a converted account backwards", () => {
    assert.equal(inboundStage("reply", "sequence_active"), "replied");
    assert.equal(inboundStage("reply", "demo_booked"), "demo_booked");
    assert.equal(inboundStage("opt_out", "beta_50"), "beta_50");
    assert.equal(inboundStage("bounce", "enriched"), "closed_lost");
    assert.equal(inboundStage("auto_reply", "sequence_active"), "sequence_active");
  });
});

describe("reply & bounce auto-stopper", () => {
  const marcus = "marcus.vance.abcd@statefarm.com";

  test("a human reply moves the card to Replied and suppresses Steps 2 and 3; retries are no-ops", async () => {
    const card = seedDeal(marcus, { metadata: { email: marcus, followups: { state: "scheduled" } } });
    seedSequence(card.id);
    const email = { from_email: `Marcus Vance <${marcus}>`, subject: "Re: pacing between statements", snippet: "Hey Layne, Tuesday at 10am works...", message_id: "gm-1" };

    const result = await applyInboundEmail(admin(), email);
    assert.equal(result.kind, "reply");
    assert.deepEqual(result.deals.map((match) => [match.from_stage, match.to_stage, match.action, match.suppressed_steps]), [["sequence_active", "replied", "stopped", [2, 3]]]);
    assert.deepEqual(steps(card.id).map((row) => row.status), ["sent", "suppressed", "suppressed"]);
    assert.match(steps(card.id)[1].error_note ?? "", /Prospect replied/);
    const meta = deal(card.id).metadata as { followups: { state: string }; last_inbound: { kind: string; excerpt: string }; replied_at: string };
    assert.equal(meta.followups.state, "cancelled");
    assert.equal(meta.last_inbound.kind, "reply");
    assert.equal(meta.last_inbound.excerpt, "Hey Layne, Tuesday at 10am works...");
    assert.ok(meta.replied_at);

    const again = await applyInboundEmail(admin(), email);
    assert.equal(again.deals[0].action, "duplicate");
  });

  test("an out-of-office reply is logged but the sequence keeps running", async () => {
    const card = seedDeal(marcus);
    seedSequence(card.id);
    const result = await applyInboundEmail(admin(), { from_email: marcus, subject: "Automatic reply: pacing", snippet: "I'm out until Jan 5." });
    assert.equal(result.deals[0].action, "logged_auto_reply");
    assert.equal(deal(card.id).stage, "sequence_active");
    assert.deepEqual(steps(card.id).map((row) => row.status), ["sent", "queued", "queued"]);
  });

  test("a bounce closes the card for the failed recipient, not the daemon sender", async () => {
    const card = seedDeal(marcus);
    seedSequence(card.id);
    const result = await applyInboundEmail(admin(), {
      from_email: "Mail Delivery Subsystem <mailer-daemon@googlemail.com>",
      subject: "Delivery Status Notification (Failure)",
      text_body: `Your message wasn't delivered to ${marcus} because the address couldn't be found.`,
    });
    assert.equal(result.prospect_email, marcus);
    assert.equal(deal(card.id).stage, "closed_lost");
    assert.equal(deal(card.id).metadata.lost_reason, "bounced");
    assert.deepEqual(steps(card.id).map((row) => row.status), ["sent", "suppressed", "suppressed"]);
  });

  test("an opt-out closes the card and flags do-not-contact", async () => {
    const card = seedDeal(marcus);
    seedSequence(card.id);
    await applyInboundEmail(admin(), { from_email: marcus, subject: "Re: pacing", snippet: "Not interested, please remove me." });
    assert.equal(deal(card.id).stage, "closed_lost");
    assert.equal(deal(card.id).metadata.do_not_contact, true);
    assert.equal(deal(card.id).metadata.lost_reason, "opted_out");
  });

  test("a reply stops every card on that exact address, including separate test cards", async () => {
    const original = seedDeal("lpstoops83+test2@gmail.com");
    const testCard = seedDeal("lpstoops83+test2@gmail.com", { external_ref: "dup:abcd1234:lpstoops83+test2@gmail.com", stage: "enriched" });
    const other = seedDeal("lpstoops83@gmail.com");
    const result = await applyInboundEmail(admin(), { from_email: "Layne <lpstoops83+test2@gmail.com>", subject: "Re: test", snippet: "Works for me" });
    assert.deepEqual(result.deals.map((match) => match.deal_id).sort(), [original.id, testCard.id].sort());
    assert.equal(deal(original.id).stage, "replied");
    assert.equal(deal(testCard.id).stage, "replied");
    assert.equal(deal(other.id).stage, "sequence_active");
  });

  test("mail from an unknown sender matches nothing and changes nothing", async () => {
    seedDeal(marcus);
    const result = await applyInboundEmail(admin(), { from_email: "newsletter@vendor.example", subject: "Weekly digest" });
    assert.deepEqual(result.deals, []);
    assert.equal(deals()[0].stage, "sequence_active");
  });
});
