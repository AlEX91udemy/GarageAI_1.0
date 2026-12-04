import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modifyâfile watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
    build: {
      // Production: минификация включена, sourcemap отключены (не отдаём исходники клиентам).
      sourcemap: false,
      minify: true,
      rollupOptions: {
        output: {
          // Библиотеки рантайма и иконок редко меняются и кэшируются отдельно
          // и кэшируются браузером отдельно от бизнес-кода.
          manualChunks(id) {
            if (id.includes('node_modules/three')) return 'three';
            if (id.includes('node_modules/react-dom') || id.includes('node_modules/react/')) return 'react_vendor';
            if (id.includes('node_modules/lucide-react')) return 'icons_vendor';
            if (id.includes('node_modules/pdfjs-dist')) return 'pdfjs_vendor';
          },
        },
      },
    },
  };
});
