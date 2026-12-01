import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const target = env.LEADERBOARD_API_URL || 'http://127.0.0.1:8000';
  const proxy = { '/api': { target }, '/docs': { target }, '/openapi.json': { target } };

  return {
    plugins: [react()],
    server: { proxy },
    preview: { proxy },
  };
});
