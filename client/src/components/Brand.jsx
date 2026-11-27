// The SyncSpace mark: an "S" drawn as one line joining two dots (two people, in sync),
// in flat colours. public/favicon.svg is the same drawing; keep them matching.
export function LogoMark({ className = 'w-9 h-9' }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden="true" focusable="false">
      <rect width="32" height="32" rx="8" fill="#e8893c" />
      <path d="M20.16 8.8A4.8 4.8 0 1 0 16 16a4.8 4.8 0 1 1-4.16 7.2" fill="none" stroke="#141a23" strokeWidth="2.8" strokeLinecap="round" />
      <circle cx="20.16" cy="8.8" r="2.7" fill="#141a23" />
      <circle cx="11.84" cy="23.2" r="2.7" fill="#141a23" />
    </svg>
  )
}

// `tone="dark"` is for light backgrounds such as the cream status bar
export function Logo({ size = 'md', tone = 'light' }) {
  const big = size === 'lg'
  const dark = tone === 'dark'
  return (
    <span className="inline-flex items-center gap-2.5">
      <LogoMark className={big ? 'w-10 h-10' : 'w-7 h-7'} />
      <span className={`font-display font-extrabold tracking-tight ${dark ? 'text-ink-950' : 'text-sand-soft'} ${big ? 'text-2xl' : 'text-lg'}`}>
        Sync<span className={dark ? 'text-rust' : 'text-ember'}>Space</span>
      </span>
    </span>
  )
}

// A flat sunset scene (teal sky, peach clouds, dark rooftops) behind full-screen pages,
// for the frosted-glass panels to sit on. `dim` darkens it for busy screens (0 to 1).
export function Wallpaper({ dim = 0, className = '' }) {
  return (
    <div aria-hidden="true" className={`pointer-events-none absolute inset-0 overflow-hidden ${className}`}>
      <svg viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice" className="absolute inset-0 w-full h-full">
        <defs>
          <linearGradient id="wallpaper-sky" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#5f8792" />
            <stop offset="0.32" stopColor="#9bb8ba" />
            <stop offset="0.55" stopColor="#e9c9a3" />
            <stop offset="0.72" stopColor="#ee9f5a" />
            <stop offset="0.9" stopColor="#d0643a" />
          </linearGradient>
        </defs>
        <rect width="1600" height="900" fill="url(#wallpaper-sky)" />
        <circle cx="1130" cy="590" r="72" fill="#f8e2bf" />
        {/* clouds: a shaded base with a lit top */}
        <g fill="#e0956a">
          <circle cx="1040" cy="470" r="70" /><circle cx="1130" cy="440" r="95" /><circle cx="1240" cy="465" r="80" /><circle cx="1330" cy="495" r="60" /><rect x="980" y="470" width="420" height="80" rx="40" />
          <circle cx="660" cy="150" r="46" /><circle cx="720" cy="130" r="60" /><circle cx="790" cy="150" r="44" /><rect x="620" y="150" width="210" height="44" rx="22" />
          <circle cx="1400" cy="230" r="34" /><circle cx="1450" cy="215" r="46" /><circle cx="1505" cy="232" r="32" /><rect x="1370" y="230" width="170" height="34" rx="17" />
        </g>
        <g fill="#f6dcbc">
          <circle cx="1040" cy="455" r="62" /><circle cx="1130" cy="425" r="86" /><circle cx="1240" cy="450" r="70" /><circle cx="1325" cy="482" r="50" />
          <circle cx="662" cy="140" r="40" /><circle cx="720" cy="120" r="52" /><circle cx="788" cy="140" r="37" />
          <circle cx="1402" cy="222" r="28" /><circle cx="1450" cy="207" r="39" /><circle cx="1503" cy="224" r="26" />
        </g>
        {/* ridges and rooftops, darkest in front */}
        <path d="M0 690 L140 640 L260 668 L420 610 L560 655 L700 628 L860 662 L1000 620 L1160 650 L1300 615 L1460 648 L1600 625 V900 H0Z" fill="#7a5a5c" opacity="0.55" />
        <path d="M0 740 L180 700 L330 725 L500 690 L680 728 L840 700 L1020 735 L1200 702 L1380 732 L1600 700 V900 H0Z" fill="#394556" />
        <path d="M0 800 H120 V770 H200 V790 H320 V755 H360 V790 H520 V780 H700 V800 H860 V765 H900 V745 H940 V800 H1120 V785 H1300 V770 H1340 V800 H1600 V900 H0Z" fill="#1f2733" />
        <rect y="840" width="1600" height="60" fill="#141a23" />
      </svg>
      {dim > 0 && <div className="absolute inset-0 bg-ink-950" style={{ opacity: dim }} />}
    </div>
  )
}
