import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
const source = join(root, 'android/app/build/outputs/apk/release/app-release.apk');
const folder = join(root, 'public/downloads');

if (!existsSync(source)) {
  throw new Error('Falta la APK compilada. Ejecuta assembleRelease antes de preparar la descarga.');
}

mkdirSync(folder, { recursive: true });
for (const name of readdirSync(folder)) {
  if (name.endsWith('.apk')) rmSync(join(folder, name), { force: true });
}

const name = `Leeto-${version}-beta.apk`;
const copy = `Leeto-${version}-beta-salva.apk`;
copyFileSync(source, join(folder, name));
copyFileSync(source, join(folder, copy));

for (const file of [name, copy]) {
  const { size } = statSync(join(folder, file));
  console.log(`${file} — ${(size / 1024 / 1024).toFixed(1)} MB`);
}
