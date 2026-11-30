/**
 * Placeholder shapes shown while the Output page loads (its code on first visit, then the result views), in the same
 * shell as the real page so nothing jumps when the values arrive. The shimmer is a CSS transform, so it keeps moving
 * while the main thread is busy preparing the results.
 */

/** One grey placeholder block; size it with classes. */
export function Bone({ className = '', width }: { className?: string; width?: number }) {
  return <div className={`nf-skeleton ${className}`} style={width ? { width } : undefined} aria-hidden />;
}

const SIDEBAR_GROUPS = [1, 5, 4];

export function OutputSkeleton() {
  return (
    <div
      className="nf-shell nf-output-page"
      style={{ ['--nf-palette-width' as string]: '224px' }}
      role="status"
      aria-busy="true"
      aria-live="polite"
      data-testid="output-skeleton"
    >
      <span className="sr-only">Loading results…</span>

      <header className="nf-header">
        <div className="flex w-full items-center justify-between gap-3 px-3 py-1.5">
          <div className="flex items-center gap-3">
            <Bone className="size-7 rounded-md" />
            <Bone className="h-8 w-20 rounded-md" />
          </div>
          <Bone className="h-4 w-36" />
        </div>
      </header>

      <aside className="nf-palette" aria-hidden>
        <div className="flex items-center gap-2 border-b border-gray-200 px-3 py-3">
          <Bone className="h-4 w-16" />
          <Bone className="h-3 w-8" />
        </div>
        <div className="space-y-4 px-3 py-3">
          {SIDEBAR_GROUPS.map((rows, g) => (
            <div key={g} className="space-y-2.5">
              <Bone className="h-3 w-20" />
              {Array.from({ length: rows }, (_, i) => (
                <div key={i} className="flex items-center gap-2.5 py-1">
                  <Bone className="size-4 rounded" />
                  <Bone className={`h-3.5 ${['w-28', 'w-36', 'w-24', 'w-32'][(g + i) % 4]}`} />
                </div>
              ))}
            </div>
          ))}
        </div>
      </aside>

      <main className="nf-canvas-panel" aria-hidden>
        <div className="min-h-0 flex-1 space-y-6 overflow-hidden p-6">
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            {[0, 1, 2, 3].map(i => (
              <div key={i} className="rounded-xl border border-gray-200 bg-white p-4">
                <Bone className="h-3 w-24" />
                <Bone className="mt-3 h-7 w-16" />
              </div>
            ))}
          </div>

          <div className="rounded-lg border border-gray-200 bg-white p-5">
            <Bone className="h-4 w-44" />
            <div className="mt-4 flex items-center gap-3">
              {[0, 1, 2, 3, 4].map(i => (
                <div key={i} className="flex flex-1 items-center gap-3">
                  <Bone className="h-14 flex-1 rounded-lg" />
                  {i < 4 && <Bone className="h-0.5 w-4" />}
                </div>
              ))}
            </div>
          </div>

          <div className="overflow-hidden rounded-lg border border-gray-200 bg-white">
            <div className="border-b border-gray-200 px-5 py-3.5">
              <Bone className="h-4 w-40" />
            </div>
            <div className="space-y-3 p-4">
              {[0, 1, 2].map(i => (
                <div key={i} className="rounded-lg border border-gray-200 p-3">
                  <div className="flex items-center justify-between">
                    <Bone className="h-4 w-48" />
                    <Bone className="h-3 w-24" />
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {[96, 132, 112, 148, 104].slice(0, 3 + i).map((w, j) => (
                      <Bone key={j} className="h-5 rounded-md" width={w} />
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}

/** Stand-in for the ER diagram while Graphviz/Mermaid draws it: a few entity boxes joined by lines. */
export function DiagramSkeleton() {
  return (
    <div className="relative min-h-[360px] p-8" role="status" aria-busy="true">
      <span className="sr-only">Drawing the diagram…</span>
      <div className="grid grid-cols-3 items-center gap-x-16 gap-y-12" aria-hidden>
        {[0, 1, 2, 3, 4, 5].map(i => (
          <div key={i} className={`rounded-lg border border-gray-200 bg-white p-3 ${i % 2 ? 'translate-y-6' : ''}`}>
            <Bone className="h-4 w-3/4" />
            <div className="mt-3 space-y-2">
              <Bone className="h-2.5 w-full" />
              <Bone className="h-2.5 w-5/6" />
              {i % 3 === 0 && <Bone className="h-2.5 w-2/3" />}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
