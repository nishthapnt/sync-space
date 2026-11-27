import { useId } from 'react'

// The SyncSpace mark: two overlapping rings (two people, one space) on the sunset gradient
export function LogoMark({ className = 'w-9 h-9' }) {
  const id = useId()
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="32" y2="32" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#FFD034" />
          <stop offset="0.45" stopColor="#FF6B6B" />
          <stop offset="1" stopColor="#8B5CF6" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="9" fill={`url(#${id})`} />
      <circle cx="12.5" cy="16" r="6.25" fill="none" stroke="#fff" strokeWidth="2.6" />
      <circle cx="19.5" cy="16" r="6.25" fill="none" stroke="#fff" strokeWidth="2.6" strokeOpacity="0.85" />
    </svg>
  )
}

export function Logo({ size = 'md' }) {
  const big = size === 'lg'
  return (
    <span className="inline-flex items-center gap-2.5">
      <LogoMark className={big ? 'w-10 h-10 drop-shadow-[0_6px_24px_rgba(255,107,107,0.45)]' : 'w-8 h-8'} />
      <span className={`font-display font-extrabold tracking-tight text-white ${big ? 'text-2xl' : 'text-lg'}`}>
        Sync<span className="text-brand">Space</span>
      </span>
    </span>
  )
}

// Slowly drifting colour blobs behind full-screen pages. `intensity` dims it for busy screens.
export function Aurora({ intensity = 1, className = '' }) {
  return (
    <div aria-hidden="true" className={`pointer-events-none absolute inset-0 overflow-hidden ${className}`} style={{ opacity: intensity }}>
      <div className="absolute -top-[20%] -left-[10%] w-[60vmax] h-[60vmax] rounded-full bg-[radial-gradient(circle,rgba(139,92,246,0.28),transparent_62%)] animate-aurora" />
      <div className="absolute top-[10%] -right-[20%] w-[55vmax] h-[55vmax] rounded-full bg-[radial-gradient(circle,rgba(240,80,154,0.20),transparent_62%)] animate-aurora-slow" />
      <div className="absolute -bottom-[30%] left-[15%] w-[55vmax] h-[55vmax] rounded-full bg-[radial-gradient(circle,rgba(255,170,60,0.16),transparent_62%)] animate-aurora" />
      {/* fine grain keeps the gradients from banding */}
      <div className="absolute inset-0 opacity-[0.035] bg-[radial-gradient(circle,#fff_1px,transparent_1px)] bg-[size:3px_3px]" />
    </div>
  )
}
