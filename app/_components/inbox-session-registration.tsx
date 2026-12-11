"use client";

import { useAuth } from "@clerk/nextjs";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import {
  alreadySyncedInSession,
  registerSessionRecipient,
  rememberSyncedInSession,
} from "./inbox-session-sync";

/**
 * Registers the signed-in user in the Recipient registry once per browser
 * session, so a producer can address them even when their `user.created`
 * webhook was missed.
 *
 * It renders nothing. The write happens through an authenticated route handler
 * rather than during a Server Component render, which Next.js forbids. A
 * signed-out visitor, or the prerender where Clerk has not loaded yet, sends
 * nothing. A failed request is not retried in a loop: the next signed-in page
 * load attempts it again, and the sync itself is idempotent.
 *
 * On success the route reconciles once, because the Inbox this session is
 * looking at may have rendered before the registration landed (for example, a
 * first-ever visit still showing the Activate form).
 */
export function InboxSessionRegistration() {
  const { isLoaded, isSignedIn, userId } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (!isLoaded || !isSignedIn || !userId) return;

    const storage =
      typeof window === "undefined" ? null : window.sessionStorage;
    if (alreadySyncedInSession(userId, storage)) return;

    void registerSessionRecipient().then((synced) => {
      if (!synced) return;
      rememberSyncedInSession(userId, storage);
      router.refresh();
    });
  }, [isLoaded, isSignedIn, userId, router]);

  return null;
}
