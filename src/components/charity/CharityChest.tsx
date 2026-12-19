/**
 * The built-in charity treasure chest, drawn with the site's own colours so it follows every theme.
 * An administrator's replacement picture (Order 34.1) takes its place inside CharityBox.
 */
export function CharityChest({ className = "", title }: { className?: string; title: string }) {
  return (
    <svg viewBox="0 0 120 120" role="img" aria-label={title} className={className}>
      <defs>
        <linearGradient id="charity-chest-gold" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="color-mix(in oklab, var(--gold) 70%, white)" />
          <stop offset="1" stopColor="var(--gold)" />
        </linearGradient>
        <linearGradient id="charity-chest-wood" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="color-mix(in oklab, var(--primary) 80%, var(--gold))" />
          <stop offset="1" stopColor="var(--primary)" />
        </linearGradient>
        <radialGradient id="charity-chest-glow" cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="var(--gold)" stopOpacity="0.55" />
          <stop offset="1" stopColor="var(--gold)" stopOpacity="0" />
        </radialGradient>
      </defs>

      <circle cx="60" cy="52" r="50" fill="url(#charity-chest-glow)" />
      <ellipse cx="60" cy="104" rx="40" ry="5" fill="var(--primary)" opacity="0.18" />

      {/* Open lid */}
      <path d="M24 52 C24 26 96 26 96 52 Z" fill="url(#charity-chest-wood)" />
      <path d="M24 52 C24 26 96 26 96 52" fill="none" stroke="url(#charity-chest-gold)" strokeWidth="4" strokeLinecap="round" />
      <path d="M40 34 C40 40 40 46 40 52 M80 34 C80 40 80 46 80 52" stroke="url(#charity-chest-gold)" strokeWidth="5" strokeLinecap="round" />

      {/* Coins */}
      <g fill="url(#charity-chest-gold)" stroke="color-mix(in oklab, var(--gold) 60%, var(--primary))" strokeWidth="1.2">
        <ellipse cx="42" cy="53" rx="10" ry="5" />
        <ellipse cx="78" cy="53" rx="10" ry="5" />
        <ellipse cx="60" cy="50" rx="11" ry="5.5" />
        <ellipse cx="51" cy="46" rx="9" ry="4.5" />
        <ellipse cx="70" cy="45" rx="9" ry="4.5" />
        <ellipse cx="60" cy="41" rx="8" ry="4" />
      </g>

      {/* Body */}
      <rect x="20" y="56" width="80" height="44" rx="9" fill="url(#charity-chest-wood)" />
      <rect x="20" y="56" width="80" height="9" rx="4.5" fill="url(#charity-chest-gold)" />
      <rect x="34" y="60" width="6" height="40" rx="2" fill="url(#charity-chest-gold)" />
      <rect x="80" y="60" width="6" height="40" rx="2" fill="url(#charity-chest-gold)" />
      <rect x="20" y="56" width="80" height="44" rx="9" fill="none" stroke="color-mix(in oklab, var(--gold) 55%, var(--primary))" strokeWidth="1.5" />

      {/* Heart */}
      <path
        d="M60 92 C49 84 45 78 49 72.5 C52 68.5 57.5 69.5 60 74 C62.5 69.5 68 68.5 71 72.5 C75 78 71 84 60 92 Z"
        fill="var(--rose)"
        stroke="url(#charity-chest-gold)"
        strokeWidth="2"
        strokeLinejoin="round"
      />

      {/* Sparkles */}
      <g fill="var(--gold)">
        <path d="M18 30 l2.2 5.8 5.8 2.2 -5.8 2.2 -2.2 5.8 -2.2 -5.8 -5.8 -2.2 5.8 -2.2 Z" />
        <path d="M100 18 l1.8 4.7 4.7 1.8 -4.7 1.8 -1.8 4.7 -1.8 -4.7 -4.7 -1.8 4.7 -1.8 Z" />
        <path d="M108 44 l1.2 3.2 3.2 1.2 -3.2 1.2 -1.2 3.2 -1.2 -3.2 -3.2 -1.2 3.2 -1.2 Z" opacity="0.8" />
      </g>
    </svg>
  );
}
