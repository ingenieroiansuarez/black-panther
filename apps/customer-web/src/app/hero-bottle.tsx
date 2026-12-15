/** Decorative hero bottle (direction A, "Medianoche neón"). Pure SVG, no assets. */
export function HeroBottle() {
  return (
    <svg
      className="hero__bottle"
      width="132"
      height="356"
      viewBox="0 0 104 280"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id="hero-bottle-glass" x1="0" x2="1">
          <stop offset="0" stopColor="#2B0F1E" />
          <stop offset=".35" stopColor="#FF4FA3" />
          <stop offset=".5" stopColor="#FFC2E0" />
          <stop offset=".7" stopColor="#C2307A" />
          <stop offset="1" stopColor="#1A0812" />
        </linearGradient>
      </defs>
      <rect x="40" y="0" width="24" height="16" rx="3" fill="var(--bp-color-brand-gold)" />
      <path
        d="M42 16h20v54c0 14 34 26 34 62v136a12 12 0 0 1-12 12H20a12 12 0 0 1-12-12V132c0-36 34-48 34-62z"
        fill="url(#hero-bottle-glass)"
      />
      <rect
        x="16"
        y="150"
        width="72"
        height="62"
        rx="4"
        fill="var(--bp-color-bg-canvas)"
        stroke="var(--bp-color-brand-gold)"
        strokeWidth="1.5"
      />
      <path
        d="M30 172h44M36 190h32"
        stroke="var(--bp-color-brand-gold)"
        strokeWidth="3"
        strokeLinecap="round"
      />
      <path
        d="M22 140c4-30 22-40 24-60"
        stroke="#fff"
        strokeOpacity=".45"
        strokeWidth="4"
        fill="none"
        strokeLinecap="round"
      />
    </svg>
  );
}
