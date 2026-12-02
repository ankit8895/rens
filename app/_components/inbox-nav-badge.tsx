import { auth } from "@clerk/nextjs/server";
import { getUnreadCount } from "@/src/notifications/inbox";

/**
 * The unread badge shown beside the Inbox link. It reads the verified session
 * to choose the Recipient, so it is a request-time component and must sit
 * behind a Suspense boundary (the navigation provides one).
 */
export async function InboxNavBadge() {
  const { userId } = await auth();
  if (!userId) return null;

  const unread = await getUnreadCount(userId);

  return (
    <span
      aria-label={`${unread} unread`}
      className="ml-1 inline-flex min-w-5 items-center justify-center rounded-full bg-foreground px-1.5 text-xs font-semibold text-background"
    >
      {unread}
    </span>
  );
}
