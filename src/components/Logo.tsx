/**
 * Brand mark: a "network peak" — three linked nodes around a hub. The tile is
 * CSS (no SVG gradient ids, which would clash between copies on one page);
 * the same drawing is in app/icon.svg and the PNG app icons in public/.
 */
export function LogoMark({
  size = 36,
  className = "",
}: {
  size?: number;
  className?: string;
}) {
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center bg-gradient-to-br from-[#3b82f6] to-[#1d3fa8] ${className}`}
      style={{ width: size, height: size, borderRadius: size * 0.234 }}
      aria-hidden="true"
    >
      <svg width={size} height={size} viewBox="0 0 64 64">
        <g
          stroke="#fff"
          strokeWidth="3.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
          opacity=".9"
        >
          <path d="M32 18 L17 44 H47 Z" />
          <path d="M32 18 V35 M17 44 L32 35 L47 44" />
        </g>
        <g fill="#fff">
          <circle cx="32" cy="18" r="5.2" />
          <circle cx="17" cy="44" r="5.2" />
          <circle cx="47" cy="44" r="5.2" />
          <circle cx="32" cy="35" r="3.4" />
        </g>
      </svg>
    </span>
  );
}
