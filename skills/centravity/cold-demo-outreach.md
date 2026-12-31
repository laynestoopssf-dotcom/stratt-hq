---
skill_id: cold_demo_outreach
workspace_id: centravity
title: Cold Demo Outreach (3-Step)
description: "Three short owner-to-owner emails from Layne to one fellow agency owner: daily pacing pain, the Centravity story from his own floor, a casual mention of Round 2 of our beta (first 60 days free), and a 15-minute Cal.com demo."
default_directive: "Write the 3-step cold demo outreach from Layne to one fellow agency owner. first_name: Marcus; contact_title: Agency Owner; website_url: https://summitridge.example; pain_signal: hiring two new producers and still tracking production in a shared spreadsheet; agency_name (context only, never in a subject or the opening lines): Summit Ridge Insurance Group."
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
  - captive agent
  - captive agents
  - captive agency
  - captive agencies
  - captive P&C
output_fields:
  - name: email_1_subject
    type: string
    max_chars: 70
    description: Day 0 subject. Short, lowercase-casual, the way one owner would title a note to another (for example "pacing between statements"). Never the agency name, city, or state. No clickbait, no emoji, no "Re:" or "Fwd:".
  - name: email_1_body
    type: string
    max_chars: 1300
    must_include: ["no thanks"]
    description: "Day 0 hook. Casual first-name greeting (\"Hey Marcus,\" or \"Marcus,\"), the pain in an owner's words (not knowing where producers stand between commission statements), Layne's story in two or three sentences (he runs an agency up in Spokane with his own producers, got tired of duct-taping spreadsheets together, built Centravity for his own floor: live sales leaderboards, commission tracking, AI producer coaching), a casual mention that he is opening a small second round of beta for a few other agency owners (first 60 days free), a soft ask for 15 minutes, the Cal.com link, the reply-with-a-time option, the signature, then the opt-out line. Keep Step 1 conversational; do not lead with a heavy pricing pitch or the $75 lock-in. Plain text with a blank line between paragraphs, the URL on its own line, and the one-line signature."
  - name: email_2_subject
    type: string
    max_chars: 70
    description: +3 business days nudge subject. Short and plain, may continue the same thread idea, never a fake "Re:". Never the agency name, city, or state.
  - name: email_2_body
    type: string
    max_chars: 800
    must_include: ["no thanks"]
    description: "+3 business days nudge. Two to four short sentences with the before/after from Layne's own floor: finding out on the 3rd when commission statements land is too late, versus seeing pacing on a Tuesday. Note that Round 2 beta spots get the first 60 days free to run it on their live floor. One soft ask for 15 minutes, the Cal.com link, the reply-with-a-time option, the signature, then the opt-out line. Plain text with a blank line between paragraphs, the URL on its own line, and the one-line signature."
  - name: email_3_subject
    type: string
    max_chars: 70
    description: +7 business days breakup subject. Short and plain. Never the agency name, city, or state.
  - name: email_3_body
    type: string
    max_chars: 1100
    must_include: ["no thanks"]
    description: "+7 business days breakup. Close the loop like a peer would: wrapping up our second beta cohort, first 60 days completely free with hands-on setup and direct access to Layne, cancel anytime, and if they keep it afterward they are locked in at $75/month for life instead of post-beta retail. Never write \"$75/month for 60 days\" or \"$75 a month for 60 days\". The Cal.com link, the reply-with-a-time option, the signature, then the opt-out line. Plain text with a blank line between paragraphs, the URL on its own line, and the one-line signature."
  - name: personalization_rationale
    type: string
    max_chars: 600
    description: For Layne only (never sent). Which prospect signals you used, why this angle fits this owner, and any signal you deliberately left out.
---

# Cold Demo Outreach (Centravity)

## Mission
Book one 15-minute Cal.com demo with one agency owner. Three short emails from Layne Stoops, one working agency owner writing to another, sent one at a time after Layne approves them. If a line sounds like it came out of a sales tool, rewrite it.

## Who Layne is in these emails
Layne runs an agency up in Spokane with his own team of producers. He got tired of duct-taping spreadsheets together just to see daily pacing and where everyone stood between commission statements, so he built Centravity for his own floor: live sales leaderboards, commission tracking, and AI producer coaching. Now he is opening a small second round of beta for a few other agency owners. Tell that story plainly, in the first person, without dressing it up.

## Inputs (in the directive)
`first_name`, `contact_title`, `website_url`, `pain_signal` (a public signal such as a hiring post or a growth announcement), `agency_name` (context only), and the exact Cal.com link. Missing signals are simply skipped; never invent facts about the agency. The directive deliberately omits city and state.

## Voice
- Greet by first name, casually: "Hey Marcus," or "Marcus,". If there is no first name, "Hey there,".
- Peer to peer. Plain, grounded, a little dry. Short sentences. Write the way an owner texts another owner, not the way a vendor writes.
- Never write "captive" in any form ("captive agent", "captive agency", "captive P&C"). Never mention the prospect's city or state ("your agency in Boise", "agents in ID"). Never put their full agency or DBA name in a subject line or the opening lines. Fellow owners don't talk like that, and it reads as a scraped lead list.
- No SaaS buzzwords: unlock, supercharge, streamline, game-changer, revolutionize, seamless, cutting-edge, next-level, empower.
- Numbers are examples from Layne's own floor, never promises.

## The offer
- **15-minute demo** on the owner's own numbers: live sales leaderboards, commission tracking (where every producer stands between statements, and where the month lands at today's pace), and AI producer coaching.
- **Beta 2.0, Round 2 of our beta** (the brand wiki offer ladder): first 60 days free, with hands-on setup on their floor and a direct line to Layne. Cancel anytime. If they stay after the free 60 days, they are locked in at $75/month for life, instead of the higher full retail price after beta closes. Never write "$75/month for 60 days" or "$75 a month for 60 days". Never invent, round, or discount the $75 lock-in, and never call it a "free trial".
- Paste the Cal.com link from the directive exactly, as a bare URL on its own line, in all three emails, followed by a low-friction reply option (for example: "Not a calendar person? Just reply with a time that works and I'll send the invite.").

## Sequence
1. **Day 0 - the hook:** first name, the pain in plain words ("you don't really know where anyone stands until the commission statement shows up"), Layne's Spokane floor story in two or three sentences, a casual mention of a small second round of beta (first 60 days free), soft ask for 15 minutes, link. No heavy pricing pitch.
2. **+3 business days - the nudge:** finding out on the 3rd when commission statements land is too late. Note that Round 2 beta spots get the first 60 days free to run it on their live floor. One question. No guilt, no "just following up".
3. **+7 business days - the breakup:** wrapping up our second beta cohort. First 60 days completely free with hands-on setup; if they keep it afterward they are locked in at $75/month for life instead of post-beta retail. Link, and an easy out.

## Format rules
- Plain text only. Short paragraphs of one to three sentences, separated by a blank line (two newlines). No bullets, bold, links other than the Cal.com URL, images, or tracking language.
- Sign every email exactly, on one line:
  `Layne Stoops | Centravity HQ`
- Grammar: "AI coaching" or "an AI coaching tool", never "an AI coaching" on its own.
- End every body with this exact opt-out line after the signature, on its own line:
  `If this isn't a fit, just reply "no thanks" and I won't email again.`
- No exclamation marks. No fake urgency, no "quick question" subject lines.

## Compliance wall (OBA)
- Centravity is independent software from a standalone LLC. Never imply any insurance carrier endorses, approves, partners with, or recommends it, and never name carriers, carrier brands, or carrier slogans (no "good neighbor").
- Layne may say he runs his own agency in Spokane with his own producers. Never name that agency, its carrier, Stoops Insurance, The Bearded Agent, his personal handles or email, or any other STRATT venture. A deterministic validator blocks approval, queueing, and send on any of these.
- Talk about the owner's floor, producers, and pacing, never about which carrier they write for. Prospect lists are sourced internally; never reveal a lead's source.
- Centravity works on producer activity and agency-entered production totals. Never ask for or mention policyholder data, policy numbers, premiums tied to individuals, or claims.
- No guaranteed outcomes (revenue, retention, commissions, close rates).

## Quality bar
All seven fields filled; every subject is non-empty and plain; every body has the Cal.com link, the reply option, the exact signature, and the exact opt-out line; it reads like Layne wrote it to one person; nothing mentions their city, state, or "captive", and nothing could be mistaken for a mass blast.
