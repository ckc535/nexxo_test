// nexxo-fp: 517a9253
"use client";
// /recover: 1) username + recovery code -> restricted recovery session,
// 2) forced "Add a new passkey" (upgrades the session to full),
// 3) the new recovery code dialog, then the wallet.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { api, isApiClientError } from "@/lib/client/api";
import { addPasskey, describeError } from "@/lib/client/passkey";
import { usernameSchema } from "@/shared/api";
import { RecoveryCodeDialog } from "./recovery-code-dialog";
import { Button, Card, LiveMessage, TextField } from "./ui";

type Step = "code" | "passkey";

export function RecoverView({ initialStep }: { initialStep: Step }) {
  const router = useRouter();
  const [step, setStep] = useState<Step>(initialStep);
  const [username, setUsername] = useState("");
  const [code, setCode] = useState("");
  const [fieldErrors, setFieldErrors] = useState<{ username?: string; code?: string }>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [newCode, setNewCode] = useState<string | null>(null);

  async function submitCode(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    setError(null);
    const u = usernameSchema.safeParse(username);
    const c = code.trim();
    const errors: { username?: string; code?: string } = {};
    if (!u.success) errors.username = u.error.issues[0]?.message ?? "Enter your username.";
    if (!c) errors.code = "Enter your recovery code.";
    else if (c.length > 64) errors.code = "That code is too long.";
    setFieldErrors(errors);
    if (!u.success || errors.code) return;

    setBusy(true);
    try {
      await api.recover({ username: u.data, recovery_code: c });
      setCode("");
      setStep("passkey");
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  async function createPasskey() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await addPasskey();
      if (res.recovery_code) setNewCode(res.recovery_code);
      else router.push("/wallet");
    } catch (err) {
      if (isApiClientError(err) && err.code === "unauthenticated") {
        // The recovery session expired (it is short-lived). Start again.
        setStep("code");
        setError("Your recovery session expired. Enter your username and recovery code again.");
      } else {
        setError(describeError(err));
      }
      setBusy(false);
    }
  }

  if (step === "passkey") {
    return (
      <Card>
        <p className="text-xs font-semibold tracking-wide text-emerald-800 uppercase dark:text-emerald-400">
          Step 2 of 2
        </p>
        <h1 className="mt-1 text-2xl font-bold tracking-tight">Add a new passkey</h1>
        <p className="mt-2 text-sm text-neutral-700 dark:text-neutral-300">
          Your recovery code worked. To finish, create a passkey on this device. Until you do, your account stays
          locked: you cannot send money.
        </p>
        <Button data-testid="add-passkey-button" className="mt-4 w-full" busy={busy} onClick={createPasskey}>
          Add a new passkey
        </Button>
        <LiveMessage message={error} className="mt-3" />
        {newCode && (
          <RecoveryCodeDialog
            code={newCode}
            title="Save your new recovery code"
            onContinue={() => router.push("/wallet")}
          />
        )}
      </Card>
    );
  }

  return (
    <Card>
      <p className="text-xs font-semibold tracking-wide text-emerald-800 uppercase dark:text-emerald-400">
        Step 1 of 2
      </p>
      <h1 className="mt-1 text-2xl font-bold tracking-tight">Recover your account</h1>
      <p className="mt-2 text-sm text-neutral-700 dark:text-neutral-300">
        Lost your passkey? Enter your username and the recovery code you saved when you signed up. The code works once;
        you get a new one at the end.
      </p>
      <form noValidate onSubmit={submitCode} className="mt-4 flex flex-col gap-4">
        <TextField
          id="recover-username"
          data-testid="recover-username"
          label="Username"
          autoComplete="username"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          required
          maxLength={32}
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          error={fieldErrors.username}
        />
        <TextField
          id="recover-code"
          data-testid="recover-code"
          label="Recovery code"
          autoComplete="off"
          autoCapitalize="characters"
          autoCorrect="off"
          spellCheck={false}
          required
          maxLength={64}
          className="font-mono"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          error={fieldErrors.code}
        />
        <Button type="submit" data-testid="recover-submit" busy={busy}>
          Continue
        </Button>
        <LiveMessage message={error} />
      </form>
      <p className="mt-4 text-center text-sm text-neutral-700 dark:text-neutral-300">
        Have your passkey?{" "}
        <Link
          href="/"
          className="font-medium text-emerald-800 underline underline-offset-2 hover:no-underline dark:text-emerald-400"
        >
          Sign in
        </Link>
      </p>
    </Card>
  );
}
