"use server";

import { auth } from "@clerk/nextjs/server";
import { revalidatePath } from "next/cache";
import {
  markAllNotificationsRead,
  markNotificationRead,
  markNotificationUnread,
  parseNotificationId,
} from "@/src/notifications/inbox";
import { syncRecipientFromSession } from "@/src/notifications/lifecycle";

/**
 * Every action derives the Inbox owner from the verified Clerk session. A
 * client-supplied ID names which Notification to act on, never whose Inbox it
 * belongs to, so one session cannot reach across to another.
 *
 * A signed-out caller gets the same treatment as the Inbox page: no mutation,
 * and a redirect to sign in. Actions are reachable directly, so the check is
 * not optional.
 */

/** The Notification ID from a form, or `null` when it is absent or malformed. */
function notificationIdFrom(formData: FormData): number | null {
  const raw = formData.get("notificationId");
  return typeof raw === "string" ? parseNotificationId(raw) : null;
}

/**
 * Runs `mutate` with the verified session's Clerk user ID, then refreshes the
 * Inbox. A signed-out caller is redirected to sign in and nothing is mutated.
 * Every action that changes read state goes through here, so the ownership
 * rule is stated once.
 */
async function withInboxOwner(
  mutate: (clerkUserId: string) => Promise<void>,
): Promise<void> {
  const { userId, redirectToSignIn } = await auth();
  if (!userId) return redirectToSignIn();

  await mutate(userId);
  revalidatePath("/inbox");
}

export async function ensureRecipientRegistered(): Promise<void> {
  const { userId } = await auth();

  if (!userId) {
    return;
  }

  // The session is verified, so this is also the session-driven registry
  // sync. A tombstoned (deleted) identity is not re-registered.
  await syncRecipientFromSession(userId);
  revalidatePath("/inbox");
}

export async function markRead(formData: FormData): Promise<void> {
  return withInboxOwner(async (userId) => {
    const notificationId = notificationIdFrom(formData);
    if (notificationId === null) return;

    await markNotificationRead(userId, notificationId, true);
  });
}

export async function markUnread(formData: FormData): Promise<void> {
  return withInboxOwner(async (userId) => {
    const notificationId = notificationIdFrom(formData);
    if (notificationId === null) return;

    await markNotificationUnread(userId, notificationId);
  });
}

export async function markAllAsRead(formData: FormData): Promise<void> {
  void formData;

  return withInboxOwner(async (userId) => {
    await markAllNotificationsRead(userId);
  });
}
