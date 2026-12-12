// nexxo-fp: 1ac62c1f
"use client";
import { Button, Logo } from "@/components/ui";

export default function ErrorPage({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main id="main" className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-4 px-4 py-16">
      <Logo className="text-xl" />
      <h1 className="text-2xl font-bold tracking-tight">Something went wrong</h1>
      <p role="alert" className="text-neutral-700 dark:text-neutral-300">
        We could not show this page. Your money is safe: nothing changes unless a transfer is confirmed.
      </p>
      <Button className="self-start" onClick={reset}>
        Try again
      </Button>
    </main>
  );
}
