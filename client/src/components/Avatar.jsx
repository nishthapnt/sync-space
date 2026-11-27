const SIZES = {
  xs: 'w-6 h-6 text-[10px]',
  sm: 'w-8 h-8 text-xs',
  md: 'w-9 h-9 text-sm',
}

// A coloured initial bubble, with a soft glow in the person's own colour
export default function Avatar({ name = '?', color = '#a1a1aa', size = 'sm', className = '', online = false }) {
  return (
    <span className={`relative inline-flex flex-shrink-0 ${className}`}>
      <span
        className={`${SIZES[size]} rounded-full flex items-center justify-center font-extrabold text-ink-950 select-none`}
        style={{
          backgroundImage: `radial-gradient(circle at 30% 25%, rgba(255,255,255,0.55), transparent 55%)`,
          backgroundColor: color,
          boxShadow: `0 0 0 2px rgba(8,7,13,0.9), 0 4px 14px -4px ${color}`,
        }}
        aria-hidden="true"
      >
        {name.charAt(0).toUpperCase()}
      </span>
      {online && (
        <span className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-400 ring-2 ring-ink-900" aria-hidden="true" />
      )}
    </span>
  )
}
