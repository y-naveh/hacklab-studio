import { defineConfig, mergeConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
import baseConfig from './vite.config';

export default defineConfig(() => {
  const cleaned = {
    ...baseConfig,
    build: {
      ...baseConfig.build,
      outDir: 'offline-app',
      rollupOptions: {
        ...baseConfig.build?.rollupOptions,
        output: undefined,
      },
    },
  };
  return mergeConfig(cleaned, { plugins: [viteSingleFile()] });
});
