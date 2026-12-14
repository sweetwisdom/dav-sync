import { defineConfig } from "mygo-cli";

export default defineConfig({
  name: "云栈备份",
  identifier: "com.cloudvault.davsync",
  version: "0.1.0",
  main: "./backend",
  devUrl: "http://localhost:5173",
  devCommand: "pnpm run dev:web",
  buildCommand: "pnpm run build:web",
  frontendDist: "dist",
  bindings: "src/mygo.ts",
  out: "build",
});
