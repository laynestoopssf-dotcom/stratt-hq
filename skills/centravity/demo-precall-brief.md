---
skill_id: demo_precall_brief
workspace_id: centravity
title: 15-Min Pre-Call Demo Brief
description: Five-part run-of-show for a booked 15-minute Centravity demo, built from the prospect card and the cold outreach already sent.
default_directive: Prepare the 15-minute pre-call demo brief for tomorrow's booked Centravity demo with the agency on the prospect card.
forbidden_terms:
  - endorsed by
  - carrier-approved
  - carrier approved
  - official partner of
  - The Bearded Agent
  - Stoops Insurance
  - Stoops Spokane
  - Bearded Apparel
  - guaranteed revenue
  - guaranteed results
  - policyholder
  - policy number
  - free trial
  - on us
output_fields:
  - name: agency_snapshot_and_outreach_context
    type: string
    max_chars: 900
    description: "(1) Agency Snapshot & Prior Outreach Context: who they are (agency, contact, location, website, pain signal), which outreach steps they received and what they replied to or booked from, and the one thing to confirm in the first 30 seconds."
  - name: spreadsheet_pain_hook_2min
    type: string
    max_chars: 700
    description: "(2) 2-Min Spreadsheet Pain Hook: two discovery questions and the exact line that reflects their spreadsheet / carrier-portal month-end pain back to them."
  - name: scoreboard_pacing_aha_5min
    type: string
    max_chars: 900
    description: "(3) 5-Min Scoreboard & Commission Pacing Aha: the demo path through the live scoreboard and month-end pacing, using example numbers sized to their agency, and the aha sentence to land."
  - name: ai_coaching_ring_wedge_5min
    type: string
    max_chars: 900
    description: "(4) 5-Min AI Coaching Ring Wedge: how to show the daily AI producer coaching nudges and call-prep prompts, the wedge versus what they use today, and one objection with its answer."
  - name: beta_close_3min
    type: string
    max_chars: 700
    description: "(5) 3-Min Round 2 Beta Close: the close script for Round 2 of our beta (first 60 days free, hands-on setup, direct access to Layne, cancel anytime, then locked in at $75/month for life if they stay), the exact ask, and the next step if they hesitate."
---

# 15-Min Pre-Call Demo Brief (Centravity)

## Mission
Layne has a booked 15-minute demo. Give him a tight run-of-show he can glance at one minute before the call: 2 + 5 + 5 + 3 minutes, opened by a 30-second snapshot.

## Inputs (in the directive)
The prospect card (agency, contact, city, state, website, pain signal, booked time) and the cold outreach steps already sent with their subjects. Never invent facts; when a signal is missing, say what to ask instead.

## Rules
- Quote the beta exactly as the brand wiki's offer ladder prices it: Round 2 of our beta, first 60 days free, cancel anytime, then locked in at $75/month for life if they stay. Never write "$75/month for 60 days" or "$75 a month for 60 days". Never invent, round, or discount the $75 lock-in, and never call it a "free trial" or anything extra "on us"; the fallback when they hesitate is a smaller first step inside the beta, not a concession.
- Operator to operator, short sentences, speakable.
- Example numbers are clearly examples sized to a 3-25 producer agency, never promises.
- Centravity uses producer activity and agency-entered production totals only. Never plan to look at policyholder data, policies, premiums tied to individuals, or claims during the demo.
- Never imply carrier endorsement and never reference Layne's insurance practice or other STRATT ventures.

## Quality bar
All five sections filled, timed to 15 minutes total, specific to this agency, and ending with a clear beta ask.
