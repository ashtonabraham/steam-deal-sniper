"use client";

import { useRef, type ReactNode } from "react";

/**
 * A header button that opens a window over the page. The window closes with
 * its Back button, the Esc key, or a click outside it.
 */
export function ModalButton({
  label,
  title,
  button,
  buttonClass,
  children,
}: {
  label: string;
  title: string;
  button: ReactNode;
  buttonClass: string;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const close = () => dialog.current?.close();
  return (
    <>
      <button type="button" aria-label={label} title={label} onClick={() => dialog.current?.showModal()} className={buttonClass}>
        {button}
      </button>
      <dialog
        ref={dialog}
        aria-label={title}
        // A click on the backdrop lands on the <dialog> itself, not its contents.
        onClick={(e) => e.target === dialog.current && close()}
        className="m-auto w-[min(32rem,calc(100vw-2rem))] rounded-2xl border border-slate-700 bg-slate-900 p-0 text-slate-100 shadow-2xl backdrop:bg-black/70 backdrop:backdrop-blur-sm"
      >
        <div className="flex items-center gap-3 border-b border-slate-800 px-4 py-3">
          <button
            type="button"
            onClick={close}
            className="rounded-lg px-2 py-1 text-sm text-slate-300 hover:bg-slate-800 hover:text-white"
          >
            ← Back
          </button>
          <h2 className="font-semibold">{title}</h2>
        </div>
        <div className="max-h-[75vh] overflow-y-auto p-5">{children}</div>
      </dialog>
    </>
  );
}
