import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { build } from 'vite';

const web = dirname(fileURLToPath(import.meta.url));
for (const [folder, base] of [
  ['public', '/assets/'], ['login', '/login-assets/'], ['admin', '/admin/assets/'], ['quiz', '/tests/assets/'],
]) {
  await build({
    root: folder === 'public' ? web : resolve(web, folder),
    base,
    build: {
      target: 'es2022',
      outDir: resolve(web, '../internal/site/bundle', folder),
      assetsDir: 'files',
      emptyOutDir: true,
      sourcemap: false,
    },
  });
}
