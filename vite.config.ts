import { defineConfig } from 'vite'

const target = 'http://127.0.0.1:' + (process.env.PORT ?? 2567)
const proxy = {
  '/api': { target },
  '/matchmake': { target },
  '^/[^/]+/[^/?]+\\?sessionId=': { target, ws: true }
}
export default defineConfig({ server: { proxy }, preview: { proxy } })
