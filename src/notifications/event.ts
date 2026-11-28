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
  | "unsafe_destination";

export type PublishResult =
  | { accepted: true; eventId: string }
  | { accepted: false; code: EventRejectionCode };

const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;

export function validateProductEvent(
  input: unknown,
): EventRejectionCode | null {
  if (typeof input !== "object" || input === null) {
    return "invalid_event";
  }

  const event = input as Partial<ProductEvent>;

  if (
    typeof event.eventId !== "string" ||
    event.eventId.trim().length === 0 ||
    typeof event.eventType !== "string" ||
    !/^[a-z][a-z0-9_-]*(\.[a-z][a-z0-9_-]*)+$/.test(event.eventType) ||
    event.schemaVersion !== 1 ||
    typeof event.title !== "string" ||
    event.title.trim().length === 0 ||
    typeof event.message !== "string" ||
    event.message.trim().length === 0 ||
    !Array.isArray(event.recipients) ||
    event.recipients.length === 0 ||
    event.recipients.some(
      (recipient) =>
        typeof recipient !== "string" || recipient.trim().length === 0,
    ) ||
    new Set(event.recipients).size !== event.recipients.length
  ) {
    return "invalid_event";
  }

  if (
    event.destination !== undefined &&
    (typeof event.destination !== "string" ||
      !isSafeDestination(event.destination))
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
