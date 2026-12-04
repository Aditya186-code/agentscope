"use client";

import { useEffect, useRef } from "react";

/** Every shortcut in the app, by where it works. Keep in sync with the key handlers. */
const SECTIONS: { title: string; keys: [string[], string][] }[] = [
  {
    title: "Everywhere",
    keys: [
      [["⌘", "K"], "Search, jump to a page, trace or project"],
      [["?"], "Show this list"],
      [["["], "Collapse or expand the sidebar"],
      [["Esc"], "Close a dialog or leave a field"],
    ],
  },
  {
    title: "Traces list",
    keys: [
      [["/"], "Search runs"],
      [["j"], "Next run"],
      [["k"], "Previous run"],
      [["↵"], "Open the selected run"],
    ],
  },
  {
    title: "A trace",
    keys: [
      [["j"], "Next step"],
      [["k"], "Previous step"],
      [["h", "←"], "Collapse step"],
      [["l", "→"], "Expand step"],
      [["e"], "Next error"],
      [["⇧", "E"], "Previous error"],
      [["t"], "Switch Transcript / Tree"],
      [["/", "⌘F"], "Find a step"],
      [["w"], "Why did this fail?"],
      [["g"], "Agent graph (multi-agent runs)"],
    ],
  },
  {
    title: "Review queue",
    keys: [
      [["g"], "Good"],
      [["b"], "Bad"],
      [["s"], "Skip"],
      [["n"], "Write a note"],
    ],
  },
];

export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: backdrop click; Esc closes a <dialog> natively
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      aria-labelledby="shortcuts-title"
      className="m-auto w-[min(640px,calc(100vw-32px))] rounded-panel border border-line bg-surface text-fg shadow-pop p-0 backdrop:bg-black/40"
    >
      <div className="p-5">
        <div className="flex items-center">
          <h2 id="shortcuts-title" className="text-md font-semibold">
            Keyboard shortcuts
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="ml-auto text-muted hover:text-fg text-xs"
          >
            Close <kbd>Esc</kbd>
          </button>
        </div>
        <div className="mt-4 grid sm:grid-cols-2 gap-x-8 gap-y-5">
          {SECTIONS.map((s) => (
            <section key={s.title}>
              <h3 className="text-2xs font-medium uppercase tracking-wider text-faint mb-2">
                {s.title}
              </h3>
              <dl className="flex flex-col gap-1.5">
                {s.keys.map(([keys, what]) => (
                  <div key={what} className="flex items-center gap-3">
                    <dt className="flex gap-1 w-16 shrink-0">
                      {keys.map((k) => (
                        <kbd key={k}>{k}</kbd>
                      ))}
                    </dt>
                    <dd className="text-muted">{what}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </div>
    </dialog>
  );
}
