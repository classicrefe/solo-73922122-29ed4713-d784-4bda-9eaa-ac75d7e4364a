import { defineConfig } from 'vitest/config';

export default defineConfig({
  server: {
    host: true,
    port: 5173,
  },
  preview: {
    host: true,
    port: 4173,
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    // 部分容器环境下 tinypool worker 回收会栈溢出，vmThreads 在同一进程内跑、退出干净
    pool: 'vmThreads',
  },
});
