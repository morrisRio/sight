import type { Request, Response } from "express";

export function createAbortError(message = "Request aborted"): Error {
  const err = new Error(message);
  err.name = "AbortError";
  return err;
}

export function isAbortError(err: unknown): boolean {
  return (
    err instanceof Error &&
    (err.name === "AbortError" || (err as { code?: string }).code === "ABORT_ERR")
  );
}

/**
 * Returns an AbortSignal that aborts as soon as the client disconnects before the
 * response has finished. Works consistently in both Node.js and Bun.
 */
export function createRequestAbortSignal(
  req: Request,
  res: Response
): { signal: AbortSignal; cleanup: () => void } {
  const ac = new AbortController();
  const socket = req.socket;

  const onAbort = () => {
    if (!res.writableEnded && !ac.signal.aborted) {
      ac.abort();
    }
  };

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    req.off("aborted", onAbort);
    res.off("close", onAbort);
    socket?.off("close", onAbort);
    res.off("finish", cleanup);
  };

  req.once("aborted", onAbort);
  res.once("close", onAbort);
  socket?.once("close", onAbort);
  res.once("finish", cleanup);

  return { signal: ac.signal, cleanup };
}
