// Phase 3H: the QC Critic's deterministic fellow-owner voice check and the drafting directive.
import assert from "node:assert/strict";
import { test } from "node:test";
import { findOutdatedPricing, outdatedPricingInDraft, roboticToneInDraft, validateCentravityDraft } from "@/lib/centravity/compliance";
import { buildOutreachDirective, firstName } from "@/lib/centravity/outreach";

const prospect = { city: "Boise", state: "ID", agencyName: "Summit Ridge Insurance Group" };

const peer = {
  email_1_subject: "pacing between statements",
  email_1_body:
    "Hey Marcus,\n\nI run an agency up in Spokane with my own team of producers, and for years I didn't really know where anyone stood until the commission statement showed up.\n\nLayne Stoops | Centravity HQ",
  personalization_rationale: "Left out Boise and the Summit Ridge Insurance Group name on purpose.",
};

test("a first-name, owner-to-owner draft with no city or agency name passes", () => {
  assert.deepEqual(roboticToneInDraft("cold_demo_outreach", peer, prospect), []);
  assert.equal(validateCentravityDraft("cold_demo_outreach", peer).valid, true);
});

test("scraped-lead tells are flagged: captive phrasing, city/state callouts, DBA name in the hook, buzzwords", () => {
  const robotic = {
    email_1_subject: "Summit Ridge Insurance Group floor visibility",
    email_1_body: "Hi Marcus,\n\nAs a captive P&C agency in Boise, you know agents in ID struggle.\n\nCentravity helps you unlock and streamline pacing.",
  };
  const found = roboticToneInDraft("cold_demo_outreach", robotic, prospect).join("\n");
  for (const tell of ["captive P&C", "Boise", "in ID", "agents in ID", "Summit Ridge Insurance Group", "unlock", "streamline"]) {
    assert.match(found, new RegExp(tell.replace(/[&]/g, "\\&")), `expected "${tell}" to be flagged`);
  }
});

test("the never-sent rationale and Layne's own Spokane line are never flagged", () => {
  const draft = { email_1_body: "Marcus,\n\nMy agency up in Spokane runs on this now.", personalization_rationale: "captive P&C in Boise" };
  assert.deepEqual(roboticToneInDraft("cold_demo_outreach", draft, prospect), []);
});

test("the drafting directive carries a first name and never the city or state", () => {
  const directive = buildOutreachDirective(
    {
      agency_name: "Summit Ridge Insurance Group",
      contact_name: "Marcus Hale",
      contact_email: "marcus@summitridge.example",
      city: "Boise",
      state: "ID",
      pain_signal: "hiring two producers",
      auto_draft: true,
    } as Parameters<typeof buildOutreachDirective>[0],
    "https://cal.com/centravity/15min",
  );
  assert.match(directive, /first_name: Marcus\n/);
  assert.doesNotMatch(directive, /Boise|\bID\b|captive/);
  assert.equal(firstName("Summit Ridge Insurance Group", "Summit Ridge Insurance Group"), null);
});

test("backwards $75-for-60-days phrasing fails; first 60 days free plus $75 lifetime lock-in passes", () => {
  for (const bad of [
    "$75/month for 60 days",
    "$75 a month for 60 days",
    "$75/mo for 60 days",
    "60 days at $75/month",
    "$50/mo",
  ]) {
    assert.ok(findOutdatedPricing("email_3_body", bad).length > 0, `expected "${bad}" to fail`);
  }
  for (const good of [
    "The first 60 days are free.",
    "If you keep it afterward you're locked in at $75/month for life.",
    "If you keep it afterward you're locked in at $75 a month for life.",
    "Round 2 of our beta: first 60 days free, then $75/month locked in for life.",
  ]) {
    assert.deepEqual(findOutdatedPricing("email_3_body", good), [], `expected "${good}" to pass`);
  }
  assert.equal(
    outdatedPricingInDraft("cold_demo_outreach", {
      email_3_body: "It's $75 a month for 60 days, cancel anytime.",
    }).length,
    1,
  );
});
