import { auth } from "@clerk/nextjs/server";
import { getInbox, type InboxFilter } from "@/src/notifications/inbox";
import {
  isRecipientDeleted,
  isRecipientRegistered,
} from "@/src/notifications/recipient";
import { ensureRecipientRegistered } from "./actions";
import { InboxList } from "./inbox";

function parseInboxFilter(value: string | string[] | undefined): InboxFilter {
  return value === "unread" ? "unread" : "all";
}

/**
 * The per-request, per-URL part of the Inbox route: it reads the verified
 * session and the URL's `filter`/`cursor`. With `partialPrefetching`, awaiting
 * `searchParams` at the page top would tie the App Shell to one URL, so the
 * page renders this component inside a Suspense boundary.
 */
export async function InboxContent({
  searchParams,
}: Pick<PageProps<"/inbox">, "searchParams">) {
  const { userId, redirectToSignIn } = await auth();

  if (!userId) {
    return redirectToSignIn();
  }

  const params = await searchParams;
  const filter = parseInboxFilter(params.filter);
  const cursor = typeof params.cursor === "string" ? params.cursor : undefined;

  const [inbox, registered, deleted] = await Promise.all([
    getInbox(userId, { filter, cursor }),
    isRecipientRegistered(userId),
    isRecipientDeleted(userId),
  ]);

  return (
    <>
      <p
        aria-live="polite"
        className="mt-1 text-sm font-medium text-zinc-700 dark:text-zinc-300"
      >
        {inbox.unreadCount} unread
      </p>
      {deleted ? (
        // A tombstoned identity keeps no Inbox. Offering activation would be a
        // dead end, since the tombstone refuses re-registration.
        <p className="mt-6 text-sm text-zinc-600 dark:text-zinc-400">
          This account has been deleted, so it no longer has an Inbox.
        </p>
      ) : registered ? (
        <InboxList inbox={inbox} filter={filter} />
      ) : (
        <form action={ensureRecipientRegistered} className="mt-6">
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            Activate your Inbox to receive notifications for this account.
          </p>
          <button
            type="submit"
            className="mt-3 inline-flex min-h-6 items-center rounded-md bg-foreground px-3 py-1 text-sm font-medium text-background hover:opacity-90"
          >
            Activate Inbox
          </button>
        </form>
      )}
    </>
  );
}
