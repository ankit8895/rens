import { auth } from "@clerk/nextjs/server";
import { Suspense } from "react";
import { getInbox, type InboxFilter } from "@/src/notifications/inbox";
import { isRecipientRegistered } from "@/src/notifications/recipient";
import { ensureRecipientRegistered } from "./actions";
import { InboxList } from "./inbox";

function inboxFilter(value: string | string[] | undefined): InboxFilter {
  return value === "unread" ? "unread" : "all";
}

/**
 * The URL-independent App Shell. With `partialPrefetching`, awaiting
 * `searchParams` at the page top would tie the shell to one URL, so the
 * URL-reading work lives in `InboxContent` behind a Suspense boundary.
 */
export default function InboxPage({ searchParams }: PageProps<"/inbox">) {
  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-10">
      <h1 className="text-2xl font-semibold tracking-tight text-black dark:text-zinc-50">
        Inbox
      </h1>
      <Suspense
        fallback={
          <p
            role="status"
            aria-live="polite"
            className="mt-6 text-sm text-zinc-600 dark:text-zinc-400"
          >
            Loading your Inbox…
          </p>
        }
      >
        <InboxContent searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

/**
 * The per-request, per-URL part of the route: it reads the verified session and
 * the URL's `filter`/`cursor`. Must stay inside the page's Suspense boundary.
 */
export async function InboxContent({
  searchParams,
}: Pick<PageProps<"/inbox">, "searchParams">) {
  const { userId, redirectToSignIn } = await auth();

  if (!userId) {
    return redirectToSignIn();
  }

  const params = await searchParams;
  const filter = inboxFilter(params.filter);
  const cursor = typeof params.cursor === "string" ? params.cursor : undefined;

  const [inbox, registered] = await Promise.all([
    getInbox(userId, { filter, cursor }),
    isRecipientRegistered(userId),
  ]);

  return (
    <>
      <p
        aria-live="polite"
        className="mt-1 text-sm font-medium text-zinc-700 dark:text-zinc-300"
      >
        {inbox.unreadCount} unread
      </p>
      {registered ? (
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
