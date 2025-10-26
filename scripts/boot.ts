import { app, BrowserWindow } from 'electron';
import * as esbuild from 'esbuild';
import * as path from 'path';
import { fileURLToPath } from 'url';
import * as fs from 'fs';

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

const isWatch = process.argv.includes('--watch');
const isBuild = process.argv.includes('--build');

if (isWatch) {
  esbuild.context(buildOptions).then(async (ctx) => {
    await ctx.watch();
    console.log('👀 Watching main.ts for changes...');
  }).catch((err) => {
    console.error('Build failed:', err);
    process.exit(1);
  });
} else if (isBuild) {
  await esbuild.build(buildOptions).catch((err) => {
    console.error('Build failed:', err);
    process.exit(1);
  });
} else {
  // Check if we have a built main.js
  const builtMain = path.join(__dirname, '../dist/main.js');
  try {
    await fs.promises.access(builtMain);
  } catch {
    // If not, just built it
    await esbuild.build(buildOptions).catch((err) => {
      console.error('Build failed:', err);
      process.exit(1);
    });
  }
}

const createWindow = async () => {
  const win = new BrowserWindow({
    width: 800,
    height: 600,
    webPreferences: {
      nodeIntegration: true, // 👈 pełny dostęp do Node.js
      contextIsolation: false,
    },
  });

  await win.loadFile('index.html');
};

app.whenReady().then(async () => {
  await createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
