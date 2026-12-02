import {
  Show,
  SignInButton,
  SignUpButton,
  UserButton,
} from "@clerk/nextjs";
import Link from "next/link";
import { Suspense } from "react";
import { InboxNavBadge } from "./inbox-nav-badge";

export function SiteNav() {
  return (
    <header className="border-b border-black/[.08] dark:border-white/[.145]">
      <div className="mx-auto flex w-full max-w-5xl items-center justify-between gap-4 px-4 py-3">
        <Link
          href="/"
          className="text-sm font-semibold tracking-tight text-black dark:text-zinc-50"
        >
          Rens
        </Link>
        <nav aria-label="Primary">
          <ul className="flex items-center gap-4">
            <Suspense
              fallback={
                <li className="h-8 w-40" aria-hidden="true" />
              }
            >
              <Show when="signed-in">
                <li>
                  <Link
                    href="/inbox"
                    className="inline-flex min-h-6 items-center rounded-md px-2 text-sm font-medium text-zinc-700 hover:bg-black/[.04] dark:text-zinc-300 dark:hover:bg-white/[.08]"
                  >
                    Inbox
                    <Suspense fallback={null}>
                      <InboxNavBadge />
                    </Suspense>
                  </Link>
                </li>
                <li>
                  <UserButton />
                </li>
              </Show>
              <Show when="signed-out">
                <li>
                  <SignInButton>
                    <span className="inline-flex min-h-6 items-center rounded-md px-2 text-sm font-medium text-zinc-700 hover:bg-black/[.04] dark:text-zinc-300 dark:hover:bg-white/[.08]">
                      Sign in
                    </span>
                  </SignInButton>
                </li>
                <li>
                  <SignUpButton>
                    <span className="inline-flex min-h-6 items-center rounded-md bg-foreground px-3 text-sm font-medium text-background hover:opacity-90">
                      Sign up
                    </span>
                  </SignUpButton>
                </li>
              </Show>
            </Suspense>
          </ul>
        </nav>
      </div>
    </header>
  );
}
