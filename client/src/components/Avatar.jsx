const SIZES = {
  xs: 'w-6 h-6 text-[10px]',
  sm: 'w-8 h-8 text-xs',
  md: 'w-9 h-9 text-sm',
}

// A flat coloured initial bubble. `ring` separates overlapping avatars; match it to the background.
export default function Avatar({ name = '?', color = '#a1a1aa', size = 'sm', className = '', online = false, ring = 'ring-ink-900' }) {
  return (
    <span className={`relative inline-flex flex-shrink-0 ${className}`}>
      <span
        className={`${SIZES[size]} rounded-full flex items-center justify-center font-extrabold text-ink-950 select-none ring-2 ${ring}`}
        style={{ backgroundColor: color }}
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
