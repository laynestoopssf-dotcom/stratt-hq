import { z } from "zod";

const name = z.string().trim().min(1).max(120);

export const merchItemSchema = z.object({
  sku: z.string().trim().min(1).max(64),
  title: z.string().trim().min(1).max(160),
  vendor_type: z.enum(["printify", "supliful"]),
  qty: z.number().int().positive().max(100),
});

/** bearded_apparel split-POD order relayed by Make.com from Stripe checkout. */
export const stripeMerchSchema = z.object({
  order_id: z.string().trim().min(1).max(100),
  customer_name: name,
  amount_cents: z.number().int().nonnegative(),
  items: z.array(merchItemSchema).min(1).max(50),
});

const email = z.email().max(254).transform((value) => value.toLowerCase());

/** Make.com maps unmapped fields to "" or null; treat both as absent. */
const optionalText = (max: number) =>
  z.preprocess((value) => (value === "" || value === null ? undefined : value), z.string().trim().min(1).max(max).optional());

export const CAL_EVENTS = [
  "BOOKING_CREATED",
  "BOOKING_RESCHEDULED",
  "BOOKING_NO_SHOW",
  "BOOKING_NO_SHOW_UPDATED",
  "BOOKING_CANCELLED",
] as const;
export type CalEvent = (typeof CAL_EVENTS)[number];

const BOOKED_EVENTS: readonly CalEvent[] = ["BOOKING_CREATED", "BOOKING_RESCHEDULED"];

/** centravity Cal.com booking lifecycle, normalized by Make.com. */
export const calBookingSchema = z
  .object({
    event: z.enum(CAL_EVENTS),
    attendee_name: name,
    agency_name: optionalText(120),
    email,
    scheduled_at: z.iso.datetime({ offset: true }).optional(),
    booking_uid: optionalText(120),
  })
  .refine((booking) => !BOOKED_EVENTS.includes(booking.event) || booking.scheduled_at, {
    message: "scheduled_at is required for BOOKING_CREATED / BOOKING_RESCHEDULED",
    path: ["scheduled_at"],
  });

/** Native Cal.com webhook body (`triggerEvent` + `payload`), relayed untouched. */
export const calNativeSchema = z.object({
  triggerEvent: z.enum(CAL_EVENTS),
  payload: z.looseObject({
    uid: optionalText(120),
    bookingUid: optionalText(120),
    startTime: z.iso.datetime({ offset: true }).optional(),
    responses: z.record(z.string(), z.unknown()).optional(),
    attendees: z
      .array(z.looseObject({ email: z.string().optional(), name: z.string().optional(), noShow: z.boolean().optional() }))
      .optional(),
  }),
});

/** centravity scraped / qualified agency lead (Make.com or the in-app simulator). */
export const leadSchema = z.object({
  agency_name: name,
  contact_name: name,
  contact_email: email,
  website_url: z.preprocess(
    (value) => (value === "" || value === null ? undefined : value),
    z.url({ protocol: /^https?$/ }).max(300).optional(),
  ),
  city: optionalText(80),
  state: optionalText(40),
  pain_signal: optionalText(500),
  /** Scraped job title, e.g. "Agency Owner". Carrier names are stripped before it reaches any template. */
  contact_title: optionalText(120),
  source: optionalText(80),
  /** Internal-only filter tag (e.g. "state_farm"); stored on the deal, never passed to outbound copy. */
  carrier_focus: z.preprocess(
    (value) => (typeof value === "string" ? value.trim().toLowerCase().replace(/[\s-]+/g, "_") || undefined : value ?? undefined),
    z.string().regex(/^[a-z0-9_]{1,40}$/, "carrier_focus must be a short slug like state_farm").optional(),
  ),
  auto_draft: z.boolean().default(true),
});

export const MAX_LEADS_PER_CALL = 10;

export const leadIngestSchema = z
  .union([z.object({ leads: z.array(leadSchema).min(1).max(MAX_LEADS_PER_CALL) }), leadSchema])
  .transform((body) => ("leads" in body ? body.leads : [body]));

/** Make.com text that may arrive as "", null, a number, or an array of header values; long bodies are clipped, not rejected. */
const clippedText = (max: number) =>
  z.preprocess((value) => {
    const raw = Array.isArray(value) ? value.filter((item) => typeof item === "string").join(", ") : typeof value === "number" ? String(value) : value;
    if (typeof raw !== "string") return raw ?? undefined;
    const trimmed = raw.trim();
    return trimmed ? trimmed.slice(0, max) : undefined;
  }, z.string().optional());

/** centravity inbound Gmail message relayed by Make.com "Watch Emails": prospect replies, out-of-office, and bounces. */
export const outreachReplySchema = z.object({
  /** `"Marcus Vance <marcus@agency.com>"` or a bare address. */
  from_email: z.string().trim().min(3).max(320),
  subject: clippedText(500),
  snippet: clippedText(2000),
  text_body: clippedText(20_000),
  thread_id: clippedText(200),
  message_id: clippedText(200),
  headers: z.preprocess(
    (value) => (value && typeof value === "object" ? value : undefined),
    z.looseObject({ auto_submitted: clippedText(200), x_autoreply: clippedText(200) }).optional(),
  ),
});

export const CONTACT_CHANNELS = ["phone", "text", "email", "in_person", "social_dm"] as const;

/**
 * stoops_spokane partner handoff. Strict: only these four fields are accepted. The channel is how the
 * agency floor should reach out, never the number/address itself.
 */
export const partnerIntakeSchema = z.strictObject({
  contact_name: z.string().trim().min(1).max(80),
  contact_channel: z.enum(CONTACT_CHANNELS),
  partner_name: name,
  general_topic: z.string().trim().min(1).max(140),
});

/** little_blueberry QR bonus-pack opt-in (COPPA: parent first name or an anonymous label only). */
export const blueberryOptinSchema = z
  .object({
    reader_label: z.string().trim().min(1).max(60).optional(),
    first_name: z.string().trim().min(1).max(40).optional(),
    book_slug: z.string().trim().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "kebab-case slug").max(80),
    bonus_pack_id: z.string().trim().min(1).max(80),
  })
  .refine((payload) => payload.reader_label || payload.first_name, {
    message: "Provide reader_label or first_name",
    path: ["reader_label"],
  });

export type StripeMerchPayload = z.input<typeof stripeMerchSchema>;
export type CalBookingPayload = z.input<typeof calBookingSchema>;
export type LeadPayload = z.input<typeof leadSchema>;
export type Lead = z.output<typeof leadSchema>;
export type OutreachReplyPayload = z.input<typeof outreachReplySchema>;
export type PartnerIntakePayload = z.input<typeof partnerIntakeSchema>;
export type BlueberryOptinPayload = z.input<typeof blueberryOptinSchema>;
