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

export const CAL_EVENTS = ["BOOKING_CREATED", "BOOKING_RESCHEDULED", "BOOKING_NO_SHOW"] as const;

/** centravity Cal.com booking lifecycle. */
export const calBookingSchema = z.object({
  event: z.enum(CAL_EVENTS),
  attendee_name: name,
  agency_name: name,
  email: z.email().max(254).transform((email) => email.toLowerCase()),
  scheduled_at: z.iso.datetime({ offset: true }),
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
export type PartnerIntakePayload = z.input<typeof partnerIntakeSchema>;
export type BlueberryOptinPayload = z.input<typeof blueberryOptinSchema>;
