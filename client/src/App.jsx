import { lazy, Suspense } from 'react'
import { BrowserRouter, Routes, Route } from 'react-router-dom'
import HomePage from './pages/HomePage'

// The room (socket.io, fabric, react-player) is only downloaded when you enter one,
// so the homepage loads fast
const RoomPage = lazy(() => import('./pages/RoomPage'))

function Loading() {
  return (
    <div className="h-screen w-screen bg-zinc-950 text-zinc-500 flex items-center justify-center text-sm">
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
