export type ProductEvent = {
  eventId: string;
  eventType: string;
  schemaVersion: 1;
  recipients: string[];
  title: string;
  message: string;
  destination?: string;
};

/**
 * The lifecycle state of an accepted Product event in the Outbox.
 */
export type EventStatus = "pending" | "complete";

/**
 * The lifecycle state of one event–Recipient delivery.
 */
export type DeliveryStatus = "pending" | "delivered" | "terminal";

export const Delivery = {
  pending: "pending",
  delivered: "delivered",
  terminal: "terminal",
} as const satisfies Record<DeliveryStatus, DeliveryStatus>;

export type InboxNotification = {
  id: number;
  eventId: string;
  title: string;
  message: string;
  destination: string | null;
  createdAt: string;
  /** When the Recipient explicitly marked this read, or `null` while unread. */
  readAt: string | null;
};

/**
 * A rejection code that means "this envelope is wrong", as opposed to the
 * retryable pre-acceptance `volume_exceeded` deferral.
 */
export type EnvelopeRejectionCode =
  | "invalid_event"
  | "invalid_recipient"
  | "unsafe_destination"
  | "too_many_recipients"
  | "content_too_large"
  | "conflicting_event";

export type EventRejectionCode = EnvelopeRejectionCode | "volume_exceeded";

/**
 * How a publish ended. `volume_exceeded` is a pre-acceptance deferral: no work
 * was accepted, and `retryAfterMs` says when the rolling window may have room
 * again. Every other rejection is a contract violation the producer must fix.
 */
export type PublishResult =
  | { accepted: true; eventId: string }
  | { accepted: false; code: EnvelopeRejectionCode }
  | { accepted: false; code: "volume_exceeded"; retryAfterMs: number };

/**
 * Upper bounds applied before durable acceptance. They keep producer contracts
 * explicit and prevent unbounded work from becoming poison outbox state.
 */
export type NotificationLimits = {
  maxRecipients: number;
  maxTitleLength: number;
  maxMessageLength: number;
  maxEventIdLength: number;
  maxEventTypeLength: number;
  maxDestinationLength: number;
  maxRecipientIdLength: number;
};

const DEFAULT_LIMITS: NotificationLimits = {
  maxRecipients: 100,
  maxTitleLength: 200,
  maxMessageLength: 4000,
  maxEventIdLength: 200,
  maxEventTypeLength: 100,
  maxDestinationLength: 2000,
  maxRecipientIdLength: 200,
};

/**
 * Reads a positive integer from the environment, falling back to `fallback`
 * for an absent, malformed, or non-positive value. Shared by the envelope
 * limits and the volume limits so the two configs read the same way.
 */
export function positiveIntFromEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined) return fallback;

  const value = Number.parseInt(raw, 10);
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

const LIMIT_ENV = {
  maxRecipients: "NOTIFICATIONS_MAX_RECIPIENTS",
  maxTitleLength: "NOTIFICATIONS_MAX_TITLE_LENGTH",
  maxMessageLength: "NOTIFICATIONS_MAX_MESSAGE_LENGTH",
  maxEventIdLength: "NOTIFICATIONS_MAX_EVENT_ID_LENGTH",
  maxEventTypeLength: "NOTIFICATIONS_MAX_EVENT_TYPE_LENGTH",
  maxDestinationLength: "NOTIFICATIONS_MAX_DESTINATION_LENGTH",
  maxRecipientIdLength: "NOTIFICATIONS_MAX_RECIPIENT_ID_LENGTH",
} as const satisfies Record<keyof NotificationLimits, string>;

export function notificationLimits(): NotificationLimits {
  const limits = {} as NotificationLimits;
  for (const [field, name] of Object.entries(LIMIT_ENV) as [
    keyof NotificationLimits,
    string,
  ][]) {
    limits[field] = positiveIntFromEnv(name, DEFAULT_LIMITS[field]);
  }
  return limits;
}

const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;
const EVENT_TYPE = /^[a-z][a-z0-9_-]*(\.[a-z][a-z0-9_-]*)+$/;

export function validateProductEvent(
  input: unknown,
  limits: NotificationLimits = notificationLimits(),
): EnvelopeRejectionCode | null {
  if (typeof input !== "object" || input === null) {
    return "invalid_event";
  }

  const event = input as Partial<ProductEvent>;

  if (
    typeof event.eventId !== "string" ||
    event.eventId.trim().length === 0 ||
    event.eventId.length > limits.maxEventIdLength ||
    typeof event.eventType !== "string" ||
    event.eventType.length > limits.maxEventTypeLength ||
    !EVENT_TYPE.test(event.eventType) ||
    event.schemaVersion !== 1 ||
    typeof event.title !== "string" ||
    event.title.trim().length === 0 ||
    typeof event.message !== "string" ||
    event.message.trim().length === 0 ||
    !Array.isArray(event.recipients) ||
    event.recipients.length === 0 ||
    event.recipients.some(
      (recipient) =>
        typeof recipient !== "string" ||
        recipient.trim().length === 0 ||
        recipient.length > limits.maxRecipientIdLength,
    ) ||
    new Set(event.recipients).size !== event.recipients.length
  ) {
    return "invalid_event";
  }

  if (event.recipients.length > limits.maxRecipients) {
    return "too_many_recipients";
  }

  if (
    event.title.length > limits.maxTitleLength ||
    event.message.length > limits.maxMessageLength
  ) {
    return "content_too_large";
  }

  if (
    event.destination !== undefined &&
    (typeof event.destination !== "string" ||
      event.destination.length > limits.maxDestinationLength ||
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

/**
 * Recipient order is not part of event identity. A retry that names the same
 * recipients in another order is the same event.
 */
export function normalizeRecipients(recipients: readonly string[]): string[] {
  return [...new Set(recipients)].sort();
}
