// nexxo-fp: 55c522b5
"use client";
// Landing page: sign in with a passkey, or sign up (username, display name, new passkey).
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { isApiClientError } from "@/lib/client/api";
import { describeError, signInWithPasskey, signUpWithPasskey } from "@/lib/client/passkey";
import { displayNameSchema, usernameSchema } from "@/shared/api";
import { RecoveryCodeDialog } from "./recovery-code-dialog";
import { Button, Card, LiveMessage, Logo, TextField } from "./ui";

type FieldErrors = { username?: string; display_name?: string };

export function Landing() {
  const router = useRouter();

  const [signInBusy, setSignInBusy] = useState(false);
  const [signInError, setSignInError] = useState<string | null>(null);

  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [signUpBusy, setSignUpBusy] = useState(false);
  const [signUpError, setSignUpError] = useState<string | null>(null);
  const [recoveryCode, setRecoveryCode] = useState<string | null>(null);

  async function signIn() {
    if (signInBusy) return;
    setSignInBusy(true);
    setSignInError(null);
    try {
      await signInWithPasskey();
      router.push("/wallet");
    } catch (err) {
      setSignInError(describeError(err));
      setSignInBusy(false);
    }
  }

  async function signUp(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (signUpBusy) return;
    setSignUpError(null);

    const u = usernameSchema.safeParse(username);
    const d = displayNameSchema.safeParse(displayName);
    const errors: FieldErrors = {};
    if (!u.success) errors.username = u.error.issues[0]?.message ?? "Enter a valid username.";
    if (!d.success) errors.display_name = "Enter a display name (1 to 64 characters).";
    setFieldErrors(errors);
    if (!u.success || !d.success) return;

    setSignUpBusy(true);
    try {
      const { recovery_code } = await signUpWithPasskey({ username: u.data, display_name: d.data });
      setRecoveryCode(recovery_code);
    } catch (err) {
      if (isApiClientError(err) && err.code === "username_taken") {
        setFieldErrors({ username: err.message });
      } else if (isApiClientError(err) && err.fields) {
        setFieldErrors({ username: err.fields.username, display_name: err.fields.display_name });
        setSignUpError(err.message);
      } else {
        setSignUpError(describeError(err));
      }
      setSignUpBusy(false);
    }
  }

  return (
    <main id="main" className="mx-auto flex w-full max-w-md flex-1 flex-col gap-6 px-4 py-10 sm:py-16">
      <header className="flex flex-col gap-3">
        <Logo className="text-xl" />
        <h1 className="text-3xl font-bold tracking-tight">Send money in a tap.</h1>
        <p className="text-neutral-700 dark:text-neutral-300">
          Hold a USD balance, send it to friends by username, and see every movement in your history.
        </p>
        <p className="rounded-lg bg-neutral-100 px-3 py-2 text-sm text-neutral-700 dark:bg-neutral-900 dark:text-neutral-300">
          <strong className="font-semibold">No passwords.</strong> A passkey is a key stored on your device and unlocked
          with your fingerprint, face or screen lock; it never leaves the device and cannot be phished.
        </p>
      </header>

      <Card>
        <h2 className="text-lg font-semibold">Welcome back</h2>
        <p className="mt-1 text-sm text-neutral-600 dark:text-neutral-400">
          Use the passkey you created when you signed up.
        </p>
        <Button data-testid="signin-button" className="mt-4 w-full" busy={signInBusy} onClick={signIn}>
          Sign in with a passkey
        </Button>
        <LiveMessage message={signInError} className="mt-3" />
      </Card>

      <Card>
        <h2 className="text-lg font-semibold">New here? Create an account</h2>
        <p className="mt-1 text-sm text-neutral-600 dark:text-neutral-400">You start with a $100.00 demo balance.</p>
        <form noValidate onSubmit={signUp} className="mt-4 flex flex-col gap-4">
          <TextField
            id="signup-username"
            data-testid="signup-username"
            label="Username"
            hint="3 to 32 characters: a-z, 0-9, _ or -. Others send you money with it."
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
            id="signup-display-name"
            data-testid="signup-display-name"
            label="Display name"
            hint="Shown to people you send money to."
            autoComplete="name"
            required
            maxLength={64}
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            error={fieldErrors.display_name}
          />
          <Button type="submit" data-testid="signup-submit" busy={signUpBusy}>
            Create a passkey and sign up
          </Button>
          <LiveMessage message={signUpError} />
        </form>
      </Card>

      <p className="text-center text-sm text-neutral-700 dark:text-neutral-300">
        Lost your passkey?{" "}
        <Link
          href="/recover"
          className="font-medium text-emerald-800 underline underline-offset-2 hover:no-underline dark:text-emerald-400"
        >
          Recover your account
        </Link>
      </p>

      {recoveryCode && <RecoveryCodeDialog code={recoveryCode} onContinue={() => router.push("/wallet")} />}
    </main>
  );
}
