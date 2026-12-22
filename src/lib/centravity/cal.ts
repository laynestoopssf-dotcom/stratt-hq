import { z } from "zod";
import { calBookingSchema, calNativeSchema, type CalEvent } from "@/lib/schemas/webhooks";

export type CalKind = "booked" | "no_show" | "cancelled";

export type CalBooking = {
  event: CalEvent;
  kind: CalKind;
  email?: string;
  attendee_name?: string;
  agency_name?: string;
  scheduled_at?: string;
  booking_uid?: string;
  /** BOOKING_NO_SHOW_UPDATED can also clear a no-show flag. */
  marked_no_show: boolean;
  format: "normalized" | "native";
};

const KIND: Record<CalEvent, CalKind> = {
  BOOKING_CREATED: "booked",
  BOOKING_RESCHEDULED: "booked",
  BOOKING_NO_SHOW: "no_show",
  BOOKING_NO_SHOW_UPDATED: "no_show",
  BOOKING_CANCELLED: "cancelled",
};

const AGENCY_KEYS = ["agency_name", "agency", "company", "company_name", "business", "organization"];

const emailSchema = z.email().max(254);

/** Cal.com `responses` values are `{ value }` objects (or raw values on older payloads). */
function responseText(responses: Record<string, unknown> | undefined, key: string): string | undefined {
  const entry = responses?.[key];
  const value = entry && typeof entry === "object" && "value" in entry ? (entry as { value: unknown }).value : entry;
  if (typeof value === "string") return value.trim() || undefined;
  if (value && typeof value === "object") {
    const name = value as { firstName?: unknown; lastName?: unknown };
    const joined = [name.firstName, name.lastName].filter((part) => typeof part === "string" && part.trim()).join(" ");
    return joined || undefined;
  }
  return undefined;
}

/** Accepts the Make.com-normalized body or the native Cal.com webhook body. */
export function parseCalWebhook(raw: unknown): { ok: true; booking: CalBooking } | { ok: false; message: string } {
  const isNative = Boolean(raw && typeof raw === "object" && "triggerEvent" in raw);

  if (!isNative) {
    const parsed = calBookingSchema.safeParse(raw);
    if (!parsed.success) return { ok: false, message: z.prettifyError(parsed.error) };
    const body = parsed.data;
    return {
      ok: true,
      booking: {
        event: body.event,
        kind: KIND[body.event],
        email: body.email,
        attendee_name: body.attendee_name,
        agency_name: body.agency_name,
        scheduled_at: body.scheduled_at,
        booking_uid: body.booking_uid,
        marked_no_show: true,
        format: "normalized",
      },
    };
  }

  const parsed = calNativeSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, message: z.prettifyError(parsed.error) };
  const { triggerEvent: event, payload } = parsed.data;
  const attendee = payload.attendees?.[0];

  const rawEmail = responseText(payload.responses, "email") ?? attendee?.email;
  const email = rawEmail ? emailSchema.safeParse(rawEmail.trim()) : undefined;
  if (email && !email.success) return { ok: false, message: "Attendee email is not a valid address." };
  const bookingUid = payload.uid ?? payload.bookingUid;
  if (!email && !bookingUid) return { ok: false, message: "Cal.com payload has no attendee email or booking uid." };
  if (KIND[event] === "booked" && !payload.startTime) {
    return { ok: false, message: "payload.startTime is required for BOOKING_CREATED / BOOKING_RESCHEDULED." };
  }

  const agency = AGENCY_KEYS.map((key) => responseText(payload.responses, key)).find(Boolean);
  return {
    ok: true,
    booking: {
      event,
      kind: KIND[event],
      email: email?.data.toLowerCase(),
      attendee_name: (responseText(payload.responses, "name") ?? attendee?.name?.trim()) || undefined,
      agency_name: agency?.slice(0, 120),
      scheduled_at: payload.startTime,
      booking_uid: bookingUid,
      marked_no_show: event !== "BOOKING_NO_SHOW_UPDATED" || attendee?.noShow !== false,
      format: "native",
    },
  };
}

const FREE_MAIL = /^(gmail|googlemail|yahoo|outlook|hotmail|live|icloud|me|aol|proton|protonmail|msn|comcast)\./;

/** "summitridge-ins.com" -> "Summitridge Ins" when the booking carries no agency field; null for free mailboxes. */
export function agencyFromEmail(email: string) {
  const host = email.split("@")[1] ?? "";
  if (!host || FREE_MAIL.test(host)) return null;
  const name = host.split(".").slice(0, -1).join(" ").replace(/[-_.]+/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase()).trim();
  return name || null;
}
