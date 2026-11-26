import { auth } from "@clerk/nextjs/server";
import {
  getInboxForRecipient,
  registerRecipient,
} from "@/src/notifications/inbox";
import { InboxList } from "./inbox";

export default async function InboxPage() {
  const { userId, redirectToSignIn } = await auth();

  if (!userId) {
    return redirectToSignIn();
  }

  await registerRecipient(userId);
  const notifications = await getInboxForRecipient(userId);

  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-10">
      <h1 className="text-2xl font-semibold tracking-tight text-black dark:text-zinc-50">
        Inbox
      </h1>
      <InboxList notifications={notifications} />
    </main>
  );
}
