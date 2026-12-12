// nexxo-fp: 705b6296
// Drizzle wraps driver errors ("Failed query: ..."); the Postgres message is on `cause`.
export async function dbErrorMessage(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (err) {
    const cause = (err as { cause?: { message?: string } }).cause;
    return `${(err as Error).message} | ${cause?.message ?? ""}`;
  }
  throw new Error("expected the database to reject the operation");
}
