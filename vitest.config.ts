import { defineConfig } from "vitest/config";

// 单独一份，避免用到 vite.config.ts 里页面的根目录
export default defineConfig({ test: { include: ["tests/**/*.test.ts"] } });
