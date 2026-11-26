import { auth } from "@clerk/nextjs/server";
import { getInboxForRecipient } from "@/src/notifications/inbox";
import { isRecipientRegistered } from "@/src/notifications/recipient";
import { ensureRecipientRegistered } from "./actions";
import { InboxList } from "./inbox";

export default async function InboxPage() {
  const { userId, redirectToSignIn } = await auth();

  if (!userId) {
    return redirectToSignIn();
  }

  const [notifications, registered] = await Promise.all([
    getInboxForRecipient(userId),
    isRecipientRegistered(userId),
  ]);

  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-10">
      <h1 className="text-2xl font-semibold tracking-tight text-black dark:text-zinc-50">
        Inbox
      </h1>
      {registered ? (
        <InboxList notifications={notifications} />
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
