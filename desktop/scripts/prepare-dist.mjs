import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_VOICE_SERVER_URL = 'https://lector-voice-server.onrender.com';
const DESKTOP_VERSION = '1.19.0';

const scriptsDir = path.dirname(fileURLToPath(import.meta.url));
const desktopDir = path.resolve(scriptsDir, '..');
const repoRoot = path.resolve(desktopDir, '..');
const rootDistDir = path.join(repoRoot, 'dist');
const appDistDir = path.join(desktopDir, 'app-dist');
const runtimeConfigPath = path.join(desktopDir, 'runtime-config.json');

const rootIndexPath = path.join(rootDistDir, 'index.html');
if (!fs.existsSync(rootIndexPath)) {
  console.error(
    `[prepare-dist] Missing root build output at ${rootIndexPath}. Run "npm run build" in the repository root first.`
  );
  process.exit(1);
}

fs.rmSync(appDistDir, { recursive: true, force: true });
fs.cpSync(rootDistDir, appDistDir, { recursive: true });

const rawServerUrl = (process.env.LECTOR_SERVER_URL || '').trim().replace(/\/+$/, '');
const serverUrl = rawServerUrl || DEFAULT_VOICE_SERVER_URL;

fs.writeFileSync(
  runtimeConfigPath,
  `${JSON.stringify({ serverUrl, version: DESKTOP_VERSION }, null, 2)}\n`,
  'utf8'
);

const stagedIndexPath = path.join(appDistDir, 'index.html');
if (!fs.existsSync(stagedIndexPath)) {
  console.error(`[prepare-dist] Failed to stage ${stagedIndexPath}.`);
  process.exit(1);
}

console.log(
  `[prepare-dist] Staged ${appDistDir} and wrote runtime-config.json (serverUrl=${serverUrl}, version=${DESKTOP_VERSION}).`
);
