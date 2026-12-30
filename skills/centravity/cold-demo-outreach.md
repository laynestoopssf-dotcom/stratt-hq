---
skill_id: cold_demo_outreach
workspace_id: centravity
title: Cold Demo Outreach (3-Step)
description: Personalized 3-step cold email sequence to one captive P&C agency owner from prospect signals, pitching the 15-minute floor scoreboard / producer commission pacing / AI objection coaching demo and the 60-day beta.
default_directive: "Write the 3-step cold demo outreach for this prospect: agency_name: Summit Ridge Insurance Group; contact_name: Dana Whitfield; city: Boise; state: ID; website_url: https://summitridge.example; pain_signal: hiring two new producers and still tracking production in a shared spreadsheet."
forbidden_terms:
  - endorsed by
  - carrier-approved
  - carrier approved
  - approved by
  - official partner of
  - partnered with
  - State Farm
  - statefarm
  - good neighbor
  - like a good neighbor
  - Bearded Agent
  - beardedagentnw
  - inwinsurancegroup
  - laynestoopssf
  - Allstate
  - Farmers Insurance
  - American Family
  - Country Financial
  - The Bearded Agent
  - Stoops Insurance
  - Stoops Spokane
  - Bearded Apparel
  - guaranteed revenue
  - guaranteed results
  - guarantee
  - policyholder
  - policy number
  - free trial
output_fields:
  - name: email_1_subject
    type: string
    max_chars: 70
    description: Day 0 subject line. Lowercase-casual or sentence case, specific to the agency or its pain signal. No clickbait, no emoji, no "Re:" or "Fwd:".
  - name: email_1_body
    type: string
    max_chars: 1100
    must_include: ["no thanks"]
    description: Day 0 email. Greeting by first name, one line proving you looked at their agency (city, website, or pain signal), the pain in their words, the 15-minute demo of the live floor scoreboard, producer commission pacing, and AI objection coaching, the Cal.com link, the reply-with-a-time option, the signature, then the opt-out line. Plain text with a blank line between paragraphs, the URL on its own line, and the one-line signature.
  - name: email_2_subject
    type: string
    max_chars: 70
    description: +3 business days nudge subject. May be a short reply-style subject on the same thread idea, never a fake "Re:".
  - name: email_2_body
    type: string
    max_chars: 800
    must_include: ["no thanks"]
    description: +3 business days nudge. Two to four short sentences with one concrete before/after of a month-end pacing moment, one soft ask for 15 minutes, the Cal.com link, the reply-with-a-time option, the signature, then the opt-out line. Plain text with a blank line between paragraphs, the URL on its own line, and the one-line signature.
  - name: email_3_subject
    type: string
    max_chars: 70
    description: +7 business days breakup subject.
  - name: email_3_body
    type: string
    max_chars: 900
    must_include: ["no thanks"]
    description: +7 business days breakup. Polite close-the-loop, the 60-day beta at the exact monthly price in the brand wiki (cancel anytime) for agencies who want in, the Cal.com link, the reply-with-a-time option, the signature, then the opt-out line. Plain text with a blank line between paragraphs, the URL on its own line, and the one-line signature.
  - name: personalization_rationale
    type: string
    max_chars: 600
    description: For Layne only (never sent). Which prospect signals you used, why this angle fits this agency, and any signal you deliberately ignored.
---

# Cold Demo Outreach (Centravity)

## Mission
Book one 15-minute Cal.com demo with one specific captive P&C agency owner. Three short, human emails from Layne Stoops at Centravity HQ, sent one at a time after Layne approves them. Every email must read as written for this one agency.

## Inputs (in the directive)
`agency_name`, `contact_name`, `contact_title`, `city`, `state`, `website_url`, `pain_signal` (public signal such as a hiring post, a growth announcement, or a review of their website), and the exact Cal.com link. Missing signals are simply skipped; never invent facts about the agency.

## The offer
- **15-minute demo** on the owner's own floor: a live agency floor scoreboard, producer commission pacing (where each producer lands at month-end at today's pace), and AI objection coaching for producers.
- **60-day beta** at the exact monthly price in the brand wiki's offer ladder, with white-glove setup and a direct founder line. Cancel anytime. Never invent, round, or discount the price, and never offer free days or a free trial.
- Paste the Cal.com link from the directive exactly, as a bare URL on its own line, in all three emails, followed by a low-friction reply option (for example: "Not a calendar person? Just reply with a time that works and I'll send the invite.").

## Sequence
1. **Day 0 - the hook:** first name, one proof-of-research line, their pain in plain words ("finding out the month is lost on the 28th"), one-sentence product promise, soft ask for 15 minutes, link.
2. **+3 business days - the nudge:** a short before/after of a month-end pacing moment. One question. No guilt.
3. **+7 business days - the breakup:** close the loop politely, mention the 60-day beta (at the wiki price) for agencies that want early access, link, and an easy out.

## Format rules
- Plain text only. Short paragraphs of one to three sentences, separated by a blank line (two newlines). No bullets, bold, links other than the Cal.com URL, images, or tracking language.
- Sign every email exactly, on one line:
  `Layne Stoops | Centravity HQ`
- Grammar: "AI coaching" or "an AI coaching tool", never "an AI coaching" on its own.
- End every body with this exact opt-out line after the signature, on its own line:
  `If this isn't a fit, just reply "no thanks" and I won't email again.`
- No exclamation marks. No fake urgency, no "quick question" subject lines, no "just following up".

## Compliance wall (OBA)
- Centravity is independent software from a standalone LLC. Never imply any insurance carrier endorses, approves, partners with, or recommends it, and never name carriers, carrier brands, or carrier slogans (no "good neighbor").
- Speak to captive P&C agency owners about their floor, producers, and month-end pacing, never about which carrier they write for. Prospect lists are sourced internally; never reveal a lead's source.
- Never mention Layne's insurance practice, The Bearded Agent, Stoops Insurance, his personal handles or email, or any other STRATT venture. A deterministic validator blocks approval, queueing, and send on any of these.
- Centravity works on producer activity and agency-entered production totals. Never ask for or mention policyholder data, policy numbers, premiums tied to individuals, or claims.
- No guaranteed outcomes (revenue, retention, commissions, close rates). Numbers are framed as examples.

## Quality bar
All seven fields filled; every subject is non-empty; every body has the Cal.com link, the reply option, the exact signature, and the exact opt-out line; subjects are specific to this agency; nothing could be mistaken for a mass blast.
