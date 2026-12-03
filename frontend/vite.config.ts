import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

const backend = process.env.VITE_DEV_BACKEND ?? 'http://127.0.0.1:8000'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': '/src' } },
  server: {
    port: 5173,
    proxy: {
      '/api': { target: backend, changeOrigin: false },
      '/ws': { target: backend.replace('http', 'ws'), ws: true, changeOrigin: false },
    },
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks(id: string) {
          if (!id.includes('node_modules')) return undefined
          if (/recharts|d3-|victory-vendor/.test(id)) return 'charts'
          // three.js, react-three-fiber, drei y sus dependencias: solo se descargan al abrir el gemelo 3D
          if (/node_modules\/(three|three-stdlib|@react-three|troika-[^/]+|maath|meshline|camera-controls|three-mesh-bvh|@monogrid|detect-gpu|its-fine|react-reconciler|suspend-react|tunnel-rat|zustand|react-use-measure|@use-gesture|stats-gl|stats\.js|hls\.js|glsl-noise|@mediapipe|webgl-sdf-generator|bidi-js|potpack)\//.test(id)) return 'three'
          if (id.includes('@supabase')) return 'supabase'
          if (/react-dom|react-router|node_modules\/react\/|scheduler/.test(id)) return 'react'
          return undefined
        },
      },
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    css: false,
    include: ['src/**/*.test.{ts,tsx}'],
  },
})
