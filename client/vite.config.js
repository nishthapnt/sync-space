import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(),tailwindcss(),],
  build: {
    // The chunks over the default 500 kB (react-player's HLS/DASH streaming engines) are only
    // loaded inside a room, never on the homepage, since the room page is lazy-loaded
    chunkSizeWarningLimit: 1000,
  },
})
