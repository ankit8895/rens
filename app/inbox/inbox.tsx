import Link from "next/link";
import { isSafeDestination } from "@/src/notifications/event";
import type { InboxFilter, InboxPageResult } from "@/src/notifications/inbox";
import { markAllAsRead, markRead, markUnread } from "./actions";

const dateFormatter = new Intl.DateTimeFormat("en", {
  dateStyle: "medium",
  timeStyle: "short",
});

function filterHref(filter: InboxFilter): string {
  return filter === "unread" ? "/inbox?filter=unread" : "/inbox?filter=all";
}

function nextHref(filter: InboxFilter, cursor: string): string {
  const params = new URLSearchParams(
    filter === "unread" ? { filter, cursor } : { cursor },
  );
  return `/inbox?${params.toString()}`;
}

export function InboxList({
  inbox,
  filter = "all",
}: {
  inbox: Pick<InboxPageResult, "notifications" | "unreadCount" | "nextCursor">;
  filter?: InboxFilter;
}) {
  const { notifications, unreadCount, nextCursor } = inbox;

  return (
    <div className="mt-6 space-y-4">
      <nav aria-label="Inbox filter" className="flex items-center gap-2">
        {(
          [
            { value: "all", label: "All" },
            { value: "unread", label: "Unread" },
          ] as const
        ).map((option) => {
          const active = filter === option.value;
          return (
            <Link
              key={option.value}
              href={filterHref(option.value)}
              aria-current={active ? "page" : undefined}
              className={
                active
                  ? "inline-flex min-h-6 items-center rounded-md bg-foreground px-3 py-1 text-sm font-medium text-background"
                  : "inline-flex min-h-6 items-center rounded-md border border-black/[.12] px-3 py-1 text-sm font-medium text-zinc-700 hover:bg-black/[.04] dark:border-white/[.2] dark:text-zinc-300 dark:hover:bg-white/[.08]"
              }
            >
              {option.label}
            </Link>
          );
        })}
        {unreadCount > 0 ? (
          <form action={markAllAsRead} className="ml-auto">
            <button
              type="submit"
              className="inline-flex min-h-6 items-center rounded-md border border-current px-3 py-1 text-sm font-medium text-zinc-700 dark:text-zinc-300"
            >
              Mark all as read
            </button>
          </form>
        ) : null}
      </nav>

      {notifications.length === 0 ? (
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          {filter === "unread"
            ? "You have no unread notifications."
            : "Your Inbox is empty."}
        </p>
      ) : (
        <ul className="space-y-3">
          {notifications.map((notification) => {
            const unread = notification.readAt === null;
            return (
              <li
                key={notification.id}
                data-notification-id={notification.id}
                data-read-state={unread ? "unread" : "read"}
                className={
                  unread
                    ? "rounded-lg border border-black/[.08] bg-white p-4 dark:border-white/[.145] dark:bg-zinc-950"
                    : "rounded-lg border border-transparent bg-zinc-50 p-4 dark:bg-zinc-900"
                }
              >
                <article>
                  <h2
                    className={
                      unread
                        ? "text-base font-semibold text-black dark:text-zinc-50"
                        : "text-base font-medium text-zinc-600 dark:text-zinc-400"
                    }
                  >
                    {notification.title}
                  </h2>
                  <p className="mt-1 whitespace-pre-wrap text-sm text-zinc-700 dark:text-zinc-300">
                    {notification.message}
                  </p>
                  <div className="mt-3 flex flex-wrap items-center gap-3 text-sm text-zinc-600 dark:text-zinc-400">
                    <time dateTime={notification.createdAt}>
                      {dateFormatter.format(
                        new Date(notification.createdAt),
                      )}
                    </time>
                    {notification.destination &&
                    isSafeDestination(notification.destination) ? (
                      <Link
                        href={notification.destination}
                        aria-label={`Open ${notification.title}`}
                        className="font-medium text-black underline underline-offset-4 dark:text-zinc-50"
                      >
                        Open
                      </Link>
                    ) : null}
                    <form
                      action={unread ? markRead : markUnread}
                      className="ml-auto"
                    >
                      <input
                        type="hidden"
                        name="notificationId"
                        value={notification.id}
                      />
                      <button
                        type="submit"
                        className="inline-flex min-h-6 items-center rounded-md px-2 text-sm font-medium text-zinc-700 underline underline-offset-4 dark:text-zinc-300"
                      >
                        {unread ? "Mark as read" : "Mark as unread"}
                      </button>
                    </form>
                  </div>
                </article>
              </li>
            );
          })}
        </ul>
      )}

      {nextCursor !== null ? (
        <p className="pt-2">
          <Link
            href={nextHref(filter, nextCursor)}
            className="inline-flex min-h-6 items-center rounded-md border border-black/[.12] px-3 py-1 text-sm font-medium text-zinc-700 hover:bg-black/[.04] dark:border-white/[.2] dark:text-zinc-300 dark:hover:bg-white/[.08]"
          >
            Older notifications
          </Link>
        </p>
      ) : null}
    </div>
  );
}
