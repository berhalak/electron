import * as esbuild from 'esbuild';
import * as path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Build main.ts before starting
const buildOptions: esbuild.BuildOptions = {
  entryPoints: [path.join(__dirname, '../main.ts')],
  bundle: true,
  platform: 'node',
  target: 'node20',
  outfile: path.join(__dirname, '../dist/main.js'),
  packages: 'external', // Automatically treat all node_modules as external
  format: 'cjs',
  sourcemap: true,
};

await esbuild.build(buildOptions).catch(err => {
  console.error('Build failed:', err);
  process.exit(1);
});
