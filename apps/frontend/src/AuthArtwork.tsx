export default function AuthArtwork() {
  return (
    <div className="auth-artwork-frame" aria-hidden="true">
      <div className="auth-artwork-dither" />
      <svg
        className="auth-artwork-svg"
        viewBox="0 0 480 560"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <defs>
          <linearGradient id="skyGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#6EC6FF" />
            <stop offset="65%" stopColor="#9EDBFF" />
            <stop offset="100%" stopColor="#D7F0FF" />
          </linearGradient>
          <pattern id="pixelDither" width="6" height="6" patternUnits="userSpaceOnUse">
            <rect width="2" height="2" fill="#0F172A" fillOpacity="0.08" />
            <rect x="3" y="3" width="2" height="2" fill="#0F172A" fillOpacity="0.06" />
          </pattern>
        </defs>

        {/* Sky Backdrop */}
        <rect width="480" height="560" rx="20" fill="url(#skyGrad)" />
        <rect width="480" height="560" rx="20" fill="url(#pixelDither)" />

        {/* Pixel Clouds */}
        <g fill="#FFFFFF" fillOpacity="0.92">
          <rect x="44" y="64" width="96" height="22" rx="4" />
          <rect x="64" y="48" width="54" height="20" rx="4" />
          <rect x="316" y="92" width="112" height="24" rx="4" />
          <rect x="338" y="74" width="66" height="22" rx="4" />
          <rect x="178" y="138" width="68" height="14" rx="3" fillOpacity="0.72" />
        </g>

        {/* Distant Pixel Hills */}
        <path d="M0 400 H480 V560 H0 Z" fill="#2E7D5B" />
        <rect x="0" y="388" width="160" height="24" fill="#3B966E" />
        <rect x="120" y="372" width="220" height="28" fill="#3B966E" />
        <rect x="310" y="384" width="170" height="24" fill="#3B966E" />

        {/* Lush Pixel Foliage */}
        <g>
          <rect x="28" y="362" width="44" height="44" rx="4" fill="#1F5E43" />
          <rect x="40" y="346" width="28" height="28" rx="4" fill="#46B37E" />
          <rect x="388" y="352" width="56" height="56" rx="4" fill="#1F5E43" />
          <rect x="402" y="334" width="34" height="34" rx="4" fill="#46B37E" />
          <rect x="76" y="424" width="16" height="16" fill="#7CE0A6" />
          <rect x="356" y="432" width="14" height="14" fill="#7CE0A6" />
          <rect x="220" y="458" width="12" height="12" fill="#7CE0A6" />
        </g>

        {/* Warm Orange Retro CRT Terminal Mascot */}
        <g transform="translate(120, 178)">
          {/* Monitor Stand */}
          <rect x="82" y="198" width="76" height="20" rx="4" fill="#9A3412" />
          <rect x="54" y="214" width="132" height="16" rx="4" fill="#7C2D12" />

          {/* Outer CRT Shell */}
          <rect x="12" y="14" width="216" height="184" rx="20" fill="#EA580C" />
          <rect x="12" y="14" width="216" height="172" rx="20" fill="#F97316" />
          <rect x="24" y="26" width="192" height="144" rx="14" fill="#FB923C" />

          {/* Inner Screen Bezel */}
          <rect x="34" y="36" width="172" height="118" rx="10" fill="#18181B" />
          <rect x="40" y="42" width="160" height="106" rx="6" fill="#09090B" />

          {/* Screen Scanlines */}
          <g fill="#22C55E" fillOpacity="0.08">
            <rect x="40" y="54" width="160" height="2" />
            <rect x="40" y="70" width="160" height="2" />
            <rect x="40" y="86" width="160" height="2" />
            <rect x="40" y="102" width="160" height="2" />
            <rect x="40" y="118" width="160" height="2" />
            <rect x="40" y="134" width="160" height="2" />
          </g>

          {/* Terminal Prompt >_ */}
          <path
            d="M68 74 L92 92 L68 110"
            stroke="#22C55E"
            strokeWidth="8"
            strokeLinecap="square"
            strokeLinejoin="miter"
          />
          <rect
            className="auth-crt-cursor"
            x="104"
            y="102"
            width="28"
            height="8"
            fill="#22C55E"
          />

          {/* Cute Status LEDs */}
          <circle cx="182" cy="176" r="5" fill="#22C55E" />
          <circle cx="164" cy="176" r="5" fill="#FDE047" />
          <rect x="40" y="172" width="44" height="8" rx="4" fill="#C2410C" />
        </g>

        {/* Bottom Caption Badge */}
        <g transform="translate(32, 494)">
          <rect width="416" height="40" rx="10" fill="#09090B" fillOpacity="0.72" />
          <text
            x="20"
            y="25"
            fill="#E4E4E7"
            fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
            fontSize="12"
            fontWeight="600"
          >
            sandbox@cloud-ide:~$ docker run --cap-drop=ALL
          </text>
        </g>
      </svg>
    </div>
  );
}
