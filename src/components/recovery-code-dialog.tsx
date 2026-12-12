// nexxo-fp: 5b3c4c6d
"use client";
// Shows a recovery code once. A modal <dialog> (focus is trapped by the browser),
// a copy button, and a "saved" checkbox that gates Continue. Escape does not
// close it: the user must confirm they saved the code.
import { useEffect, useId, useRef, useState } from "react";
import { Button, focusRing } from "./ui";

export function RecoveryCodeDialog({
  code,
  title = "Save your recovery code",
  onContinue,
}: {
  code: string;
  title?: string;
  onContinue: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descId = useId();
  const checkboxId = useId();
  const [saved, setSaved] = useState(false);
  const [copyStatus, setCopyStatus] = useState<string | null>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => dialog?.close();
  }, []);

  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopyStatus("Copied to the clipboard.");
    } catch {
      setCopyStatus("Copying is blocked here. Select the code and copy it by hand.");
    }
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      aria-describedby={descId}
      onCancel={(e) => e.preventDefault()}
      onClose={(e) => {
        // Some browsers force-close a modal on a repeated Escape. Keep it open
        // until the user confirms, unless it is being unmounted.
        const dialog = e.currentTarget;
        if (dialog.isConnected && !dialog.open) dialog.showModal();
      }}
      className="m-auto w-[calc(100%-2rem)] max-w-md rounded-2xl border border-neutral-200 bg-white p-0 text-neutral-900 shadow-xl backdrop:bg-neutral-950/60 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-100"
    >
      <div className="flex flex-col gap-4 p-6">
        <h2 id={titleId} className="text-lg font-semibold">
          {title}
        </h2>
        <p id={descId} className="text-sm text-neutral-700 dark:text-neutral-300">
          If you lose every passkey, this code is the only way back into your account. We show it once and cannot show
          it again. Store it somewhere safe, such as a password manager.
        </p>
        <p
          data-testid="recovery-code"
          aria-label="Recovery code"
          className="rounded-xl border border-dashed border-emerald-600 bg-emerald-50 px-4 py-4 text-center font-mono text-xl font-semibold tracking-wider break-all select-all sm:text-2xl dark:border-emerald-500 dark:bg-emerald-950"
        >
          {code}
        </p>
        <div className="flex items-center gap-3">
          <Button variant="secondary" onClick={copy}>
            Copy code
          </Button>
          <p role="status" aria-live="polite" className="text-sm text-neutral-600 dark:text-neutral-400">
            {copyStatus}
          </p>
        </div>
        <div className="flex items-start gap-3">
          <input
            id={checkboxId}
            type="checkbox"
            data-testid="recovery-code-saved"
            checked={saved}
            onChange={(e) => setSaved(e.target.checked)}
            className={`mt-0.5 size-5 shrink-0 accent-emerald-700 ${focusRing}`}
          />
          <label htmlFor={checkboxId} className="text-sm">
            I have saved my recovery code somewhere safe.
          </label>
        </div>
        <Button data-testid="recovery-code-continue" disabled={!saved} onClick={onContinue}>
          Continue
        </Button>
      </div>
    </dialog>
  );
}
