// nexxo-fp: 86f58226
import Link from "next/link";
import { Logo } from "@/components/ui";

export default function NotFound() {
  return (
    <main id="main" className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-4 px-4 py-16">
      <Logo className="text-xl" />
      <h1 className="text-2xl font-bold tracking-tight">Page not found</h1>
      <p className="text-neutral-700 dark:text-neutral-300">That page does not exist.</p>
      <Link
        href="/"
        className="font-medium text-emerald-800 underline underline-offset-2 hover:no-underline dark:text-emerald-400"
      >
        Go to the start page
      </Link>
    </main>
  );
}
