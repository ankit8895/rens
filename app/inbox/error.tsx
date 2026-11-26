"use client";

export default function InboxError({ retry }: { retry: () => void }) {
  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-10">
      <h1 className="text-2xl font-semibold tracking-tight text-black dark:text-zinc-50">
        Inbox
      </h1>
      <div
        role="alert"
        className="mt-6 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-900 dark:border-red-900 dark:bg-red-950 dark:text-red-100"
      >
        <p>We couldn&apos;t load your Inbox.</p>
        <button
          type="button"
          onClick={retry}
          className="mt-3 inline-flex min-h-6 items-center rounded-md border border-current px-3 py-1 font-medium"
        >
          Try again
        </button>
      </div>
    </main>
  );
}
