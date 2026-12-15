// Acknowledgement links in reminder emails. The token names one occurrence (one event
// on one day) and carries an HMAC of it, so it cannot be guessed or moved to another
// day, and nothing has to be stored for it. Opening the link never acknowledges:
// only the explicit confirmation on the page does.
import { createHmac, timingSafeEqual } from "node:crypto";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const sign = (occurrenceId: string, secret: string) =>
  createHmac("sha256", secret).update(`calendar-ack:${occurrenceId}`).digest("base64url");

export function ackSecret(): string | null {
  const secret = process.env["CALENDAR_ACK_SECRET"];
  return secret && secret.length >= 32 ? secret : null;
}

export function ackToken(occurrenceId: string, secret: string): string {
  return `${occurrenceId}.${sign(occurrenceId, secret)}`;
}

/** The occurrence a token names, or null for a damaged or forged one. */
export function readAckToken(token: string, secret: string): string | null {
  const dot = token.indexOf(".");
  if (dot < 0) return null;
  const occurrenceId = token.slice(0, dot);
  if (!UUID.test(occurrenceId)) return null;
  const given = Buffer.from(token.slice(dot + 1));
  const expected = Buffer.from(sign(occurrenceId, secret));
  return given.length === expected.length && timingSafeEqual(given, expected) ? occurrenceId : null;
}
