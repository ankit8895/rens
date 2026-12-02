import { Suspense } from "react";
import { InboxContent } from "./inbox-content";

/**
 * The URL-independent App Shell. The per-URL read lives in `InboxContent`
 * behind a Suspense boundary, so the shell is shared across links to `/inbox`.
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
