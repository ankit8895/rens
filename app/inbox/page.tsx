import { auth } from "@clerk/nextjs/server";
import { getInbox, type InboxFilter } from "@/src/notifications/inbox";
import { isRecipientRegistered } from "@/src/notifications/recipient";
import { ensureRecipientRegistered } from "./actions";
import { InboxList } from "./inbox";

function inboxFilter(value: string | string[] | undefined): InboxFilter {
  return value === "unread" ? "unread" : "all";
}

export default async function InboxPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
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
    <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight text-black dark:text-zinc-50">
          Inbox
        </h1>
        <p
          aria-live="polite"
          className="text-sm font-medium text-zinc-700 dark:text-zinc-300"
        >
          {inbox.unreadCount} unread
        </p>
      </div>
      {registered ? (
        <InboxList
          inbox={inbox}
          filter={filter}
        />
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
    </main>
  );
}
