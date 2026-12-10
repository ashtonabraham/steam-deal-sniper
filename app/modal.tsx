"use client";

import { useRef, type ReactNode } from "react";

/**
 * A header button that opens a window over the page. The window closes with
 * its X button, the Esc key, or a click outside it.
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
        <div className="flex items-center justify-between gap-3 border-b border-slate-800 py-3 pl-5 pr-3">
          <h2 className="font-semibold">{title}</h2>
          <button
            type="button"
            onClick={close}
            aria-label="Close"
            title="Close"
            className="flex size-8 items-center justify-center rounded-lg text-slate-400 outline-none hover:bg-slate-800 hover:text-white focus-visible:ring-2 focus-visible:ring-sky-500"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden className="size-5">
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </div>
        <div className="max-h-[75vh] overflow-y-auto p-5">{children}</div>
      </dialog>
    </>
  );
}
