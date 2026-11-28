/**
 * Backdrop — Haikei-style (haikei.app) layered SVG scenery, hand-authored
 * for Voxa's palette: two soft organic blobs + a low wave layer, blurred
 * into the deep background. Static SVG (no runtime cost beyond one paint),
 * fixed behind everything, pointer-transparent.
 */
export function Backdrop() {
  return (
    <div className="fixed inset-0 overflow-hidden pointer-events-none" style={{ zIndex: 0 }} aria-hidden>
      <svg className="absolute inset-0 w-full h-full" viewBox="0 0 1440 900" preserveAspectRatio="xMidYMid slice" focusable="false">
        <defs>
          <linearGradient id="bk-blob-a" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#8B7CC7" stopOpacity="0.15" />
            <stop offset="100%" stopColor="#5A3B8C" stopOpacity="0.05" />
          </linearGradient>
          <linearGradient id="bk-blob-b" x1="1" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#5A3B8C" stopOpacity="0.16" />
            <stop offset="100%" stopColor="#2A1E4D" stopOpacity="0.04" />
          </linearGradient>
          <linearGradient id="bk-wave" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#2A1E4D" stopOpacity="0.55" />
            <stop offset="100%" stopColor="#2A1E4D" stopOpacity="0.12" />
          </linearGradient>
        </defs>
        {/* organic blob, top-left */}
        <path fill="url(#bk-blob-a)" d="M-120,-80 C140,-150 330,-40 350,110 C370,260 210,330 60,320 C-90,310 -190,210 -185,80 C-182,-10 -180,-40 -120,-80 Z" />
        {/* organic blob, bottom-right */}
        <path fill="url(#bk-blob-b)" d="M1560,640 C1460,520 1290,540 1230,660 C1170,780 1290,900 1440,910 C1590,920 1660,790 1560,640 Z" />
        {/* layered waves along the bottom */}
        <path fill="url(#bk-wave)" opacity="0.38" d="M0,690 C240,640 420,730 720,700 C1020,670 1200,610 1440,660 L1440,900 L0,900 Z" />
        <path fill="url(#bk-wave)" opacity="0.26" d="M0,760 C260,720 520,790 820,760 C1100,733 1260,700 1440,735 L1440,900 L0,900 Z" />
      </svg>
      <div className="absolute inset-0" style={{ backdropFilter: "blur(0px)" }} />
    </div>
  );
}
