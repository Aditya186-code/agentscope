/**
 * Shown instantly on navigation while a page's server work runs (every app page is
 * dynamic). The header stays mounted; this only fills the content area.
 */
export default function Loading() {
  return (
    <div
      className="flex-1 flex flex-col min-h-0"
      role="status"
      aria-busy="true"
      aria-label="Loading"
    >
      <div className="h-11 border-b border-line px-4 flex items-center gap-3">
        <div className="h-3.5 w-28 rounded bg-raised animate-pulse" />
        <div className="h-3 w-40 rounded bg-raised animate-pulse opacity-60" />
      </div>
      <div className="px-4 py-3 flex flex-col gap-2.5">
        {Array.from({ length: 9 }, (_, i) => (
          <div
            // biome-ignore lint/suspicious/noArrayIndexKey: static placeholder rows
            key={i}
            className="h-5 rounded bg-raised animate-pulse"
            style={{ width: `${92 - ((i * 17) % 35)}%`, opacity: 1 - i * 0.07 }}
          />
        ))}
      </div>
    </div>
  );
}
