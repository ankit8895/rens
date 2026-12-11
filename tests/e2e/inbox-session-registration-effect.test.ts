import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const harness = vi.hoisted(() => ({
  auth: {
    isLoaded: true,
    isSignedIn: true,
    userId: "user_test_ticket05_session_effect_20261210",
  } as { isLoaded: boolean; isSignedIn: boolean; userId: string | null },
  effects: [] as Array<() => void | (() => void)>,
  refreshes: 0,
  registrations: [] as Array<() => void>,
  storage: null as Storage | null,
}));

vi.mock("@clerk/nextjs", () => ({ useAuth: () => harness.auth }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({
    refresh: () => {
      harness.refreshes += 1;
    },
  }),
}));
vi.mock("react", () => ({
  useEffect: (effect: () => void | (() => void)) => {
    harness.effects.push(effect);
  },
}));
vi.mock("../../app/_components/inbox-session-sync", async () => {
  const actual = await vi.importActual<
    typeof import("../../app/_components/inbox-session-sync")
  >("../../app/_components/inbox-session-sync");
  return {
    ...actual,
    registerSessionRecipient: () => {
      let resolve!: (value: boolean) => void;
      const promise = new Promise<boolean>((done) => {
        resolve = done;
      });
      harness.registrations.push(() => resolve(true));
      return promise;
    },
  };
});

import { InboxSessionRegistration } from "../../app/_components/inbox-session-registration";
import { sessionSyncFlag } from "../../app/_components/inbox-session-sync";

/** Runs the component body then its effect. */
function render(): void {
  harness.effects = [];
  InboxSessionRegistration();
  harness.effects.forEach((effect) => effect());
}

beforeEach(() => {
  harness.auth = {
    isLoaded: true,
    isSignedIn: true,
    userId: "user_test_ticket05_session_effect_20261210",
  };
  harness.effects = [];
  harness.refreshes = 0;
  harness.registrations = [];
  harness.storage = {
    getItem: () => null,
    setItem: vi.fn(),
  } as unknown as Storage;
  vi.stubGlobal("window", { sessionStorage: harness.storage });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("InboxSessionRegistration", () => {
  it("sends one registration for a signed-in session", () => {
    render();

    expect(harness.registrations).toHaveLength(1);
  });

  it("sends nothing while Clerk is loading", () => {
    harness.auth = { isLoaded: false, isSignedIn: true, userId: "user_a" };
    render();

    expect(harness.registrations).toEqual([]);
  });

  it("sends nothing for a signed-out visitor", () => {
    harness.auth = { isLoaded: true, isSignedIn: false, userId: null };
    render();

    expect(harness.registrations).toEqual([]);
  });

  it("reconciles the route once the registration lands", async () => {
    render();
    harness.registrations[0]!();
    await Promise.resolve();
    await Promise.resolve();

    expect(harness.refreshes).toBe(1);
  });

  it("skips the request when this session already synced", () => {
    const userId = harness.auth.userId!;
    harness.storage = {
      getItem: (key: string) => (key === sessionSyncFlag(userId) ? "1" : null),
      setItem: vi.fn(),
    } as unknown as Storage;
    vi.stubGlobal("window", { sessionStorage: harness.storage });

    render();

    expect(harness.registrations).toEqual([]);
  });
});
