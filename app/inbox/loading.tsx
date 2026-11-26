export default function InboxLoading() {
  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-10">
      <p
        role="status"
        aria-live="polite"
        className="text-sm text-zinc-600 dark:text-zinc-400"
      >
        Loading your Inbox…
      </p>
    </main>
  );
}
