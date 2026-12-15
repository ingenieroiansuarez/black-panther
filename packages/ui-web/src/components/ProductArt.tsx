import { useId } from "react";

export type ProductArtKind = "PRODUCT" | "SERVICE" | "RENTAL" | "PACKAGE" | "CUSTOM";

export interface ProductArtProps {
  kind: ProductArtKind;
  /** Any stable string (an item id): picks the silhouette and palette. */
  seed: string;
  className?: string;
}

/** Stable small hash, so one item always gets the same art. */
function hash(seed: string) {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const PALETTES = [
  ["#FF4FA3", "#E8C15A"],
  ["#E8C15A", "#FF4FA3"],
  ["#FF6FB5", "#B88CFF"],
  ["#F3D68A", "#FF4FA3"],
] as const;

/** Neon line silhouettes, drawn in a 100 x 100 box. */
const SHAPES: Record<ProductArtKind, string[]> = {
  PRODUCT: [
    // wine bottle
    "M45 14h10v18c0 4 8 8 8 18v34a4 4 0 0 1-4 4H41a4 4 0 0 1-4-4V50c0-10 8-14 8-18z",
    // spirits bottle
    "M44 12h12v10l6 8v54a4 4 0 0 1-4 4H42a4 4 0 0 1-4-4V30l6-8z",
    // magnum / champagne
    "M46 10h8v14c0 6 12 10 12 24v36a4 4 0 0 1-4 4H38a4 4 0 0 1-4-4V48c0-14 12-18 12-24z",
  ],
  SERVICE: [
    // martini glass
    "M28 22h44L50 52zM50 52v26M38 80h24",
    // coupe
    "M30 30c0 14 40 14 40 0zM50 42v36M38 80h24",
  ],
  RENTAL: [
    // speaker
    "M34 14h32v72H34zM50 62m-11 0a11 11 0 1 0 22 0a11 11 0 1 0-22 0M50 30m-5 0a5 5 0 1 0 10 0a5 5 0 1 0-10 0",
  ],
  PACKAGE: [
    // disco ball
    "M50 12v14M50 56m-26 0a26 26 0 1 0 52 0a26 26 0 1 0-52 0M24 56h52M50 30v52M30 40h40M30 72h40",
  ],
  CUSTOM: ["M50 18l9 22 24 2-18 16 6 24-21-13-21 13 6-24-18-16 24-2z"],
};

/**
 * Generated neon art for items without a photo. Decorative only: the card
 * already names the item, so this is hidden from assistive technology.
 */
export function ProductArt({ kind, seed, className }: ProductArtProps) {
  const id = useId().replace(/:/g, "");
  const h = hash(seed);
  const shapes = SHAPES[kind] ?? SHAPES.CUSTOM;
  const path = shapes[h % shapes.length]!;
  const [a, b] = PALETTES[(h >>> 4) % PALETTES.length]!;
  const tilt = ((h >>> 8) % 13) - 6;
  return (
    <svg
      className={["bp-art", className].filter(Boolean).join(" ")}
      viewBox="0 0 100 100"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <radialGradient id={`${id}-bg`} cx="0.7" cy="0.25" r="0.9">
          <stop offset="0" stopColor={a} stopOpacity="0.38" />
          <stop offset="0.55" stopColor="#1E1623" stopOpacity="0.4" />
          <stop offset="1" stopColor="#07050A" />
        </radialGradient>
        <linearGradient id={`${id}-line`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={a} />
          <stop offset="1" stopColor={b} />
        </linearGradient>
        <filter id={`${id}-glow`} x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="2.4" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>
      <rect width="100" height="100" fill={`url(#${id}-bg)`} />
      <g className="bp-art__lines" stroke={b} strokeOpacity="0.14" strokeWidth="0.4">
        {[20, 40, 60, 80].map((x) => (
          <line key={x} x1={x} y1="0" x2={x - 30} y2="100" />
        ))}
      </g>
      <g className="bp-art__shape" transform={`rotate(${tilt} 50 50)`} filter={`url(#${id}-glow)`}>
        <path
          d={path}
          fill="none"
          stroke={`url(#${id}-line)`}
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </g>
    </svg>
  );
}
