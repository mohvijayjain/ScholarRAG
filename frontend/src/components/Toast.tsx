import { useEffect } from "react";

export type ToastKind = "progress" | "success" | "info" | "error";

export interface ToastState {
  id: number;
  kind: ToastKind;
  message: string;
}

const AUTO_DISMISS_MS = 6000;

export default function Toast({
  toast,
  onDismiss,
}: {
  toast: ToastState | null;
  onDismiss: () => void;
}) {
  // Progress toasts stay until the upload finishes; errors stay until dismissed.
  useEffect(() => {
    if (!toast || toast.kind === "progress" || toast.kind === "error") return;
    const t = window.setTimeout(onDismiss, AUTO_DISMISS_MS);
    return () => window.clearTimeout(t);
  }, [toast, onDismiss]);

  const styles: Record<ToastKind, string> = {
    progress: "bg-ink text-white",
    success: "bg-lime text-ink",
    info: "bg-card text-ink border border-border",
    error: "bg-card text-[#B42318] border-2 border-[#B42318]",
  };

  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-4 bottom-4 z-50 flex justify-center sm:inset-x-auto sm:right-6 sm:bottom-6"
    >
      {toast && (
        <div
          className={`pointer-events-auto flex max-w-md items-center gap-3 rounded-full px-5 py-3 text-sm font-semibold shadow-[0_6px_24px_rgba(0,0,0,0.12)] ${styles[toast.kind]}`}
        >
          {toast.kind === "progress" && (
            <span aria-hidden="true" className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-lime" />
          )}
          <span className="[overflow-wrap:anywhere]">{toast.message}</span>
          {toast.kind !== "progress" && (
            <button
              type="button"
              onClick={onDismiss}
              aria-label="Dismiss notification"
              className="-mr-1 shrink-0 rounded-full p-1 hover:bg-black/10"
            >
              <svg aria-hidden="true" viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round">
                <path d="M6 6l12 12M18 6 6 18" />
              </svg>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
