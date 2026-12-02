"use server";

import { auth } from "@clerk/nextjs/server";
import { revalidatePath } from "next/cache";
import {
  markAllNotificationsRead,
  markNotificationRead,
  markNotificationUnread,
} from "@/src/notifications/inbox";
import { registerRecipient } from "@/src/notifications/recipient";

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
  if (typeof raw !== "string" || !/^\d+$/.test(raw)) return null;

  const id = Number.parseInt(raw, 10);
  return Number.isSafeInteger(id) ? id : null;
}

export async function ensureRecipientRegistered(): Promise<void> {
  const { userId } = await auth();

  if (!userId) {
    return;
  }

  await registerRecipient(userId);
  revalidatePath("/inbox");
}

export async function markRead(formData: FormData): Promise<void> {
  const { userId, redirectToSignIn } = await auth();
  if (!userId) return redirectToSignIn();

  const notificationId = notificationIdFrom(formData);
  if (notificationId === null) return;

  await markNotificationRead(userId, notificationId, true);
  revalidatePath("/inbox");
}

export async function markUnread(formData: FormData): Promise<void> {
  const { userId, redirectToSignIn } = await auth();
  if (!userId) return redirectToSignIn();

  const notificationId = notificationIdFrom(formData);
  if (notificationId === null) return;

  await markNotificationUnread(userId, notificationId);
  revalidatePath("/inbox");
}

export async function markAllAsRead(formData: FormData): Promise<void> {
  void formData;

  const { userId, redirectToSignIn } = await auth();
  if (!userId) return redirectToSignIn();

  await markAllNotificationsRead(userId);
  revalidatePath("/inbox");
}
