export type ProductEvent = {
  eventId: string;
  eventType: string;
  schemaVersion: 1;
  recipients: string[];
  title: string;
  message: string;
  destination?: string;
};

export type InboxNotification = {
  id: number;
  eventId: string;
  title: string;
  message: string;
  destination: string | null;
  createdAt: string;
};

export type EventRejectionCode =
  | "invalid_event"
  | "invalid_recipient"
  | "unsafe_destination"
  | "duplicate_event";

export type PublishResult =
  | { accepted: true; eventId: string }
  | { accepted: false; code: EventRejectionCode };

const MAX_TITLE_LENGTH = 160;
const MAX_MESSAGE_LENGTH = 4_000;
const MAX_RECIPIENTS = 100;
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;

export function validateProductEvent(
  input: ProductEvent,
): EventRejectionCode | null {
  if (
    !input ||
    typeof input.eventId !== "string" ||
    input.eventId.trim().length === 0 ||
    typeof input.eventType !== "string" ||
    !/^[a-z][a-z0-9_-]*(\.[a-z][a-z0-9_-]*)+$/.test(input.eventType) ||
    input.schemaVersion !== 1 ||
    typeof input.title !== "string" ||
    input.title.trim().length === 0 ||
    input.title.length > MAX_TITLE_LENGTH ||
    typeof input.message !== "string" ||
    input.message.trim().length === 0 ||
    input.message.length > MAX_MESSAGE_LENGTH ||
    !Array.isArray(input.recipients) ||
    input.recipients.length === 0 ||
    input.recipients.length > MAX_RECIPIENTS ||
    input.recipients.some(
      (recipient) => typeof recipient !== "string" || recipient.trim().length === 0,
    ) ||
    new Set(input.recipients).size !== input.recipients.length
  ) {
    return "invalid_event";
  }

  if (
    input.destination !== undefined &&
    !isSafeDestination(input.destination)
  ) {
    return "unsafe_destination";
  }

  return null;
}

export function isSafeDestination(value: string): boolean {
  return (
    value.startsWith("/") &&
    !value.startsWith("//") &&
    !value.includes("\\") &&
    !CONTROL_CHARACTERS.test(value)
  );
}
