import Link from "next/link";
import {
  isSafeDestination,
  type InboxNotification,
} from "@/src/notifications/event";

const dateFormatter = new Intl.DateTimeFormat("en", {
  dateStyle: "medium",
  timeStyle: "short",
});

export function InboxList({
  notifications,
}: {
  notifications: InboxNotification[];
}) {
  if (notifications.length === 0) {
    return (
      <p className="mt-6 text-sm text-zinc-600 dark:text-zinc-400">
        Your Inbox is empty.
      </p>
    );
  }

  return (
    <ul className="mt-6 space-y-3">
      {notifications.map((notification) => (
        <li
          key={notification.eventId}
          className="rounded-lg border border-black/[.08] bg-white p-4 dark:border-white/[.145] dark:bg-zinc-950"
        >
          <article>
            <h2 className="text-base font-semibold text-black dark:text-zinc-50">
              {notification.title}
            </h2>
            <p className="mt-1 whitespace-pre-wrap text-sm text-zinc-700 dark:text-zinc-300">
              {notification.message}
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-3 text-sm text-zinc-600 dark:text-zinc-400">
              <time dateTime={notification.createdAt}>
                {dateFormatter.format(new Date(notification.createdAt))}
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
            </div>
          </article>
        </li>
      ))}
    </ul>
  );
}
