"use client";

import { useAuth } from "@clerk/nextjs";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { startInboxLiveUpdates } from "./inbox-live-session";

/**
 * Opens the authenticated live-update stream for the signed-in session and
 * re-renders the route (Server Components included, so the Inbox list and the
 * navigation badge both reconcile) whenever the stream says the durable Inbox
 * changed. It renders nothing.
 *
 * A signed-out visitor, or the server-side prerender where Clerk has not yet
 * loaded, opens no connection: the effect only starts once the session is
 * known to be signed in.
 */
export function InboxLiveUpdates() {
  const { isLoaded, isSignedIn } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (!isLoaded || !isSignedIn) return;

    const live = startInboxLiveUpdates({
      url: "/inbox/stream",
      refresh: () => router.refresh(),
    });

    return () => live.stop();
  }, [isLoaded, isSignedIn, router]);

  return null;
}
