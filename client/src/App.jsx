import { lazy, Suspense } from 'react'
import { BrowserRouter, Routes, Route } from 'react-router-dom'
import HomePage from './pages/HomePage'
import { LogoMark } from './components/Brand'

// The room (socket.io, fabric, react-player) is only downloaded when you enter one,
// so the homepage loads fast
const RoomPage = lazy(() => import('./pages/RoomPage'))

function Loading() {
  return (
    <div role="status" className="h-screen w-screen bg-ink-950 text-zinc-400 flex flex-col items-center justify-center gap-4 text-sm">
      <span className="relative">
        <span className="absolute -inset-3 rounded-2xl bg-brand opacity-40 blur-xl animate-pulse" />
        <LogoMark className="relative w-12 h-12 animate-float" />
      </span>
      Loading room…
    </div>
  )
}

export default function App() {
  return (
    <BrowserRouter>
      <Suspense fallback={<Loading />}>
        <Routes>
          <Route path="/"             element={<HomePage />} />
          <Route path="/room/:roomId" element={<RoomPage />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  )
}
