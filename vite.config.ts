import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  base: './',
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/, priority: 3 },
            { name: 'controls', test: /node_modules[\\/]@rc-component[\\/]/, priority: 2 },
            { name: 'antd', test: /node_modules[\\/](antd|@ant-design)[\\/]/, priority: 1 },
          ],
        },
      },
    },
  },
  server: {
    // Keep the port in sync with devUrl in mygo.config.ts.
    port: 5173,
    strictPort: true,
    fs: {
      deny: [
        '.env', '.env.*', '*.{crt,pem,key,p12,pfx,cer,der}', '.npmrc', '.yarnrc.yml', '**/.git/**',
        '**/design/dav-demo.txt',
      ],
    },
    // The development app and the packaged builds are not the page's.
    watch: { ignored: ['**/.mygo/**', '**/build/**'] },
  },
});
