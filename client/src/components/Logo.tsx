export function LogoMark({ size = 44 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 512 512" aria-hidden="true">
      <defs>
        <linearGradient id="vx-bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#2A1E4D" /><stop offset="1" stopColor="#0E0B1D" />
        </linearGradient>
        <linearGradient id="vx-core" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#C9C2E3" /><stop offset="1" stopColor="#5A3B8C" />
        </linearGradient>
      </defs>
      <rect width="512" height="512" rx="116" fill="url(#vx-bg)" />
      <path d="M356 108a150 150 0 0 1 48 84" fill="none" stroke="#5A3B8C" strokeWidth="20" strokeLinecap="round" />
      <path d="M330 66a196 196 0 0 1 76 118" fill="none" stroke="#8B7CC7" strokeWidth="20" strokeLinecap="round" opacity="0.65" />
      <circle cx="256" cy="272" r="118" fill="url(#vx-core)" />
      <g fill="#0E0B1D">
        <rect x="196" y="238" width="24" height="68" rx="12" />
        <rect x="244" y="212" width="24" height="120" rx="12" />
        <rect x="292" y="238" width="24" height="68" rx="12" />
      </g>
    </svg>
  );
}
