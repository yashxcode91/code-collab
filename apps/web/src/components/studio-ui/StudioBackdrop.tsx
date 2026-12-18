/**
 * Fixed full-viewport atmospheric background for Dashboard and Studio routes (`z-0`).
 * Combines engineering precision geometry (subtle orthographic grid lines, radial-vignetted
 * dot matrix, concentric orbit rings) with dual light-source spotlights: a warm Solar Tangerine
 * glow paired with a neutral silver counterbalance so `.glass-surface` and `.glass-mirror`
 * layers visibly refract light above both Slate-Charcoal Dark and Light Alabaster canvases.
 */
export function StudioBackdrop() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden"
      style={{ contain: 'strict', transform: 'translateZ(0)' }}
    >
      {/* 1. Focused Solar Tangerine Top Spotlight rendered via radial gradient (no blur filter readback) */}
      <div
        className="absolute left-[-12%] top-[-18%] h-[680px] w-[680px] rounded-full dark:hidden"
        style={{
          background:
            'radial-gradient(circle, rgba(var(--studio-rgb), 0.14) 0%, rgba(var(--studio-rgb), 0.04) 42%, transparent 72%)',
        }}
      />
      <div
        className="hidden dark:block absolute left-[-12%] top-[-18%] h-[680px] w-[680px] rounded-full"
        style={{
          background:
            'radial-gradient(circle, rgba(var(--studio-rgb), 0.085) 0%, rgba(var(--studio-rgb), 0.025) 42%, transparent 72%)',
        }}
      />

      {/* 2. Cool Silver Counterbalance Halo on Opposite Diagonal */}
      <div
        className="absolute bottom-[-20%] right-[-14%] h-[640px] w-[640px] rounded-full dark:hidden"
        style={{
          background:
            'radial-gradient(circle, rgba(148, 163, 184, 0.2) 0%, rgba(148, 163, 184, 0.06) 44%, transparent 72%)',
        }}
      />
      <div
        className="hidden dark:block absolute bottom-[-20%] right-[-14%] h-[640px] w-[640px] rounded-full"
        style={{
          background:
            'radial-gradient(circle, rgba(148, 163, 184, 0.09) 0%, rgba(148, 163, 184, 0.025) 44%, transparent 72%)',
        }}
      />

      {/* 3. Subtle Mist Behind Center Horizon */}
      <div
        className="absolute left-1/2 top-[28%] h-[440px] w-[720px] -translate-x-1/2 rounded-full dark:hidden"
        style={{
          background:
            'radial-gradient(ellipse, rgba(var(--studio-rgb), 0.06) 0%, transparent 70%)',
        }}
      />
      <div
        className="hidden dark:block absolute left-1/2 top-[28%] h-[440px] w-[720px] -translate-x-1/2 rounded-full"
        style={{
          background:
            'radial-gradient(ellipse, rgba(203, 213, 225, 0.045) 0%, transparent 70%)',
        }}
      />

      {/* 4. Architectural Orthographic Line Grid masked radially toward viewport perimeter */}
      <div
        className="absolute inset-0 opacity-[0.42] dark:opacity-[0.34]"
        style={{
          backgroundImage:
            'linear-gradient(to right, hsl(var(--border) / 0.55) 1px, transparent 1px), linear-gradient(to bottom, hsl(var(--border) / 0.55) 1px, transparent 1px)',
          backgroundSize: '72px 72px',
          maskImage:
            'radial-gradient(ellipse 80% 72% at 50% 24%, black 22%, transparent 96%)',
          WebkitMaskImage:
            'radial-gradient(ellipse 80% 72% at 50% 24%, black 22%, transparent 96%)',
        }}
      />

      {/* 5. Fine Precision Dot Matrix via lightweight CSS background gradient */}
      <div
        className="absolute inset-0 opacity-60 dark:opacity-100"
        style={{
          backgroundImage:
            'radial-gradient(circle at 1.5px 1.5px, rgba(148, 163, 184, 0.28) 1px, transparent 0)',
          backgroundSize: '24px 24px',
          maskImage:
            'radial-gradient(ellipse 68% 58% at 50% 28%, black 18%, transparent 92%)',
          WebkitMaskImage:
            'radial-gradient(ellipse 68% 58% at 50% 28%, black 18%, transparent 92%)',
        }}
      />

      {/* 6. Large Concentric Reference Circles Framing the Workspace Stage */}
      <div className="hidden lg:block absolute left-1/2 top-[160px] h-[780px] w-[780px] -translate-x-1/2 rounded-full border border-slate-900/[0.04] dark:border-white/[0.04]" />
      <div className="hidden xl:block absolute left-1/2 top-[40px] h-[1060px] w-[1060px] -translate-x-1/2 rounded-full border border-slate-900/[0.025] dark:border-white/[0.025]" />
    </div>
  );
}
