// nexxo-fp: 5c1fd171
"use client";
// /settings: passkey count, add a passkey, reset the recovery code, sign out.
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api, isApiClientError } from "@/lib/client/api";
import { addPasskey, describeError } from "@/lib/client/passkey";
import { useSessionRedirect } from "@/lib/client/session-redirect";
import type { MeResponse } from "@/shared/api";
import { RecoveryCodeDialog } from "./recovery-code-dialog";
import { Button, Card, LiveMessage } from "./ui";

type Busy = null | "passkey" | "code" | "signout";
type Message = { tone: "success" | "error"; text: string } | null;

export function SettingsView() {
  const router = useRouter();
  const redirectOnAuthError = useSessionRedirect();
  const [me, setMe] = useState<MeResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadCount, setReloadCount] = useState(0);
  const [busy, setBusy] = useState<Busy>(null);
  const [passkeyMessage, setPasskeyMessage] = useState<Message>(null);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [signOutError, setSignOutError] = useState<string | null>(null);
  const [recoveryCode, setRecoveryCode] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api.me().then(
      (res) => {
        if (cancelled) return;
        if (res.session_kind === "recovery") {
          router.replace("/recover");
          return;
        }
        setMe(res);
        setLoadError(null);
      },
      (err: unknown) => {
        if (cancelled || redirectOnAuthError(err)) return;
        setLoadError(describeError(err));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [reloadCount, redirectOnAuthError, router]);

  async function onAddPasskey() {
    if (busy) return;
    setBusy("passkey");
    setPasskeyMessage(null);
    try {
      const res = await addPasskey();
      setPasskeyMessage({ tone: "success", text: "Passkey added. You can now sign in with it." });
      if (res.recovery_code) setRecoveryCode(res.recovery_code);
      setReloadCount((n) => n + 1);
    } catch (err) {
      if (!redirectOnAuthError(err)) setPasskeyMessage({ tone: "error", text: describeError(err) });
    } finally {
      setBusy(null);
    }
  }

  async function onResetCode() {
    if (busy) return;
    setBusy("code");
    setCodeError(null);
    try {
      const res = await api.resetRecoveryCode();
      setRecoveryCode(res.recovery_code);
    } catch (err) {
      if (!redirectOnAuthError(err)) setCodeError(describeError(err));
    } finally {
      setBusy(null);
    }
  }

  async function onSignOut() {
    if (busy) return;
    setBusy("signout");
    setSignOutError(null);
    try {
      await api.logout();
    } catch (err) {
      // Already signed out (expired session) is a success from the user's point of view.
      if (!(isApiClientError(err) && err.code === "unauthenticated")) {
        setSignOutError(describeError(err));
        setBusy(null);
        return;
      }
    }
    router.replace("/");
    router.refresh();
  }

  if (!me) {
    return (
      <div className="flex flex-col gap-4">
        <h1 className="text-2xl font-bold tracking-tight">Settings</h1>
        {loadError ? (
          <Card>
            <h2 className="font-semibold">We could not load your settings</h2>
            <LiveMessage message={loadError} className="mt-3" />
            <Button className="mt-4" variant="secondary" onClick={() => setReloadCount((n) => n + 1)}>
              Try again
            </Button>
          </Card>
        ) : (
          <div role="status" aria-live="polite">
            <span className="sr-only">Loading your settings…</span>
            <div className="h-40 animate-pulse rounded-2xl bg-neutral-200 motion-reduce:animate-none dark:bg-neutral-800" />
          </div>
        )}
        <SignOutCard busy={busy === "signout"} disabled={busy !== null} error={signOutError} onSignOut={onSignOut} />
      </div>
    );
  }

  const count = me.passkey_count;

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-bold tracking-tight">Settings</h1>

      <Card>
        <h2 className="text-lg font-semibold">Passkeys</h2>
        <p className="mt-1 text-sm text-neutral-700 dark:text-neutral-300">
          You have <strong data-testid="passkey-count">{count}</strong> {count === 1 ? "passkey" : "passkeys"}. Add one
          on each device you use, so losing a device does not lock you out.
        </p>
        <Button
          className="mt-4"
          data-testid="add-passkey-button"
          busy={busy === "passkey"}
          disabled={busy !== null}
          onClick={onAddPasskey}
        >
          Add a passkey
        </Button>
        <LiveMessage message={passkeyMessage?.text ?? null} tone={passkeyMessage?.tone} className="mt-3" />
      </Card>

      <Card>
        <h2 className="text-lg font-semibold">Recovery code</h2>
        <p className="mt-1 text-sm text-neutral-700 dark:text-neutral-300">
          Lost your code? Make a new one. Your old code stops working straight away.
        </p>
        <Button
          className="mt-4"
          variant="secondary"
          data-testid="reset-recovery-code-button"
          busy={busy === "code"}
          disabled={busy !== null}
          onClick={onResetCode}
        >
          Reset recovery code
        </Button>
        <LiveMessage message={codeError} className="mt-3" />
      </Card>

      <SignOutCard busy={busy === "signout"} disabled={busy !== null} error={signOutError} onSignOut={onSignOut} />

      {recoveryCode && (
        <RecoveryCodeDialog
          code={recoveryCode}
          title="Save your new recovery code"
          onContinue={() => setRecoveryCode(null)}
        />
      )}
    </div>
  );
}

function SignOutCard({
  busy,
  disabled,
  error,
  onSignOut,
}: {
  busy: boolean;
  disabled: boolean;
  error: string | null;
  onSignOut: () => void;
}) {
  return (
    <Card>
      <h2 className="text-lg font-semibold">Sign out</h2>
      <p className="mt-1 text-sm text-neutral-700 dark:text-neutral-300">Ends this session on this device.</p>
      <Button
        className="mt-4"
        variant="danger"
        data-testid="signout-button"
        busy={busy}
        disabled={disabled}
        onClick={onSignOut}
      >
        Sign out
      </Button>
      <LiveMessage message={error} className="mt-3" />
    </Card>
  );
}
