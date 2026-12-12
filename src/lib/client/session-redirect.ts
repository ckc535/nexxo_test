// nexxo-fp: 15d1ecfd
"use client";
// Sends the user to the right page when the API says the session is gone or restricted.
import { useRouter } from "next/navigation";
import { useCallback } from "react";
import { isApiClientError } from "./api";

/**
 * Returns a handler that redirects on auth errors and reports whether it did:
 * - 401 unauthenticated: the session expired or was revoked, go to "/".
 * - 403 from a recovery session: finish recovery on /recover.
 */
export function useSessionRedirect() {
  const router = useRouter();
  return useCallback(
    (err: unknown, opts: { recoveryOn403?: boolean } = {}): boolean => {
      if (!isApiClientError(err)) return false;
      if (err.code === "unauthenticated") {
        router.replace("/");
        return true;
      }
      if (err.code === "forbidden" && opts.recoveryOn403) {
        router.replace("/recover");
        return true;
      }
      return false;
    },
    [router],
  );
}
