import { createHmac } from "node:crypto";
import { normalizeRecipients, type ProductEvent } from "./event";

/**
 * Event-level deduplication is retained as a keyed, non-reversible digest of
 * the normalized envelope. The digest key can be rotated: each record names the
 * key version that produced it, and older versions stay valid for comparison.
 */
export type DigestKey = {
  version: number;
  secret: string;
};

/**
 * The digest keys available to this process, oldest first. They come from
 * `NOTIFICATIONS_DIGEST_KEYS` (a comma-separated `version:secret` list, newest
 * last). Older versions must be kept after a rotation so historical digests
 * still compare.
 *
 * Outside development the keys are required: a missing or unusable value throws
 * rather than falling back to a shipped secret, so a deployment cannot quietly
 * weaken event identity. In development a stable fallback keeps local work and
 * tests running.
 */
export function digestKeys(): DigestKey[] {
  const raw = process.env["NOTIFICATIONS_DIGEST_KEYS"];

  if (!raw) {
    if (process.env["NODE_ENV"] === "production") {
      throw new Error(
        "NOTIFICATIONS_DIGEST_KEYS must be set to key event deduplication.",
      );
    }
    return [{ version: 1, secret: "notifications-dev-digest-key" }];
  }

  const keys = raw
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0)
    .map((entry) => {
      const separator = entry.indexOf(":");
      if (separator === -1) return null;

      const version = Number.parseInt(entry.slice(0, separator), 10);
      const secret = entry.slice(separator + 1);
      if (!Number.isInteger(version) || version <= 0 || secret.length === 0) {
        return null;
      }

      return { version, secret };
    })
    .filter((key): key is DigestKey => key !== null)
    .sort((a, b) => a.version - b.version);

  if (keys.length > 0) return keys;

  if (process.env["NODE_ENV"] === "production") {
    throw new Error(
      "NOTIFICATIONS_DIGEST_KEYS must contain at least one valid `version:secret` entry.",
    );
  }
  return [{ version: 1, secret: "notifications-dev-digest-key" }];
}

export function currentDigestKey(keys: DigestKey[] = digestKeys()): DigestKey {
  return keys[keys.length - 1]!;
}

/**
 * The canonical, identity-bearing form of an accepted envelope: the recipient
 * set is normalized so order is irrelevant, and every field a conflicting reuse
 * would change is included.
 */
export function canonicalEnvelope(event: ProductEvent): string {
  return JSON.stringify({
    eventId: event.eventId,
    eventType: event.eventType,
    schemaVersion: event.schemaVersion,
    recipients: normalizeRecipients(event.recipients),
    title: event.title,
    message: event.message,
    destination: event.destination ?? null,
  });
}

/**
 * A keyed digest of the canonical envelope under one key version. Two envelopes
 * produce the same digest only when they are the same event.
 */
export function envelopeDigestFor(
  event: ProductEvent,
  key: DigestKey,
): string {
  return createHmac("sha256", key.secret)
    .update(canonicalEnvelope(event))
    .digest("hex");
}

/**
 * The digest of `event` under the key version `version`, using the matching key
 * from `keys`. Returns `null` when that version is no longer configured, in
 * which case a historical digest cannot be re-derived and identity is unknown.
 */
export function envelopeDigestAtVersion(
  event: ProductEvent,
  version: number,
  keys: DigestKey[] = digestKeys(),
): string | null {
  const key = keys.find((candidate) => candidate.version === version);
  return key ? envelopeDigestFor(event, key) : null;
}
