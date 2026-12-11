import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  alreadySyncedInSession,
  registerSessionRecipient,
  rememberSyncedInSession,
  sessionSyncFlag,
} from "../../app/_components/inbox-session-sync";

/** A minimal in-memory `sessionStorage` stand-in. */
function memoryStorage(): Storage {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
    removeItem: (key: string) => {
      values.delete(key);
    },
    clear: () => values.clear(),
    key: () => null,
    length: 0,
  } as Storage;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("once-per-session guard", () => {
  it("keys the flag by identity, so two users do not share it", () => {
    expect(sessionSyncFlag("user_a")).not.toBe(sessionSyncFlag("user_b"));
  });

  it("reports unsynced until the identity is remembered", () => {
    const storage = memoryStorage();

    expect(alreadySyncedInSession("user_a", storage)).toBe(false);
    rememberSyncedInSession("user_a", storage);
    expect(alreadySyncedInSession("user_a", storage)).toBe(true);
  });

  it("does not leak one identity's flag to another", () => {
    const storage = memoryStorage();
    rememberSyncedInSession("user_a", storage);

    expect(alreadySyncedInSession("user_b", storage)).toBe(false);
  });

  it("fails open when storage is missing or throws", () => {
    expect(alreadySyncedInSession("user_a", null)).toBe(false);
    const throwing = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    } as unknown as Storage;

    expect(alreadySyncedInSession("user_a", throwing)).toBe(false);
    expect(() => rememberSyncedInSession("user_a", throwing)).not.toThrow();
  });
});

describe("registerSessionRecipient", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
  });

  it("POSTs to the authenticated route and reports success", async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));

    await expect(registerSessionRecipient(fetchMock)).resolves.toBe(true);
    expect(fetchMock).toHaveBeenCalledWith("/inbox/register", {
      method: "POST",
    });
  });

  it("reports failure for a non-2xx response", async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 401 }));

    await expect(registerSessionRecipient(fetchMock)).resolves.toBe(false);
  });

  it("reports failure, not a throw, when the request cannot be sent", async () => {
    const fetchMock = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });

    await expect(registerSessionRecipient(fetchMock)).resolves.toBe(false);
  });
});
