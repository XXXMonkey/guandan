import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const template = fs.readFileSync(path.join(root, 'src/template.html'), 'utf8');
const logic = fs.readFileSync(path.join(root, 'src/logic.js'), 'utf8');
const audio = fs.readFileSync(path.join(root, 'src/audio.js'), 'utf8');
const ui = fs.readFileSync(path.join(root, 'src/ui.js'), 'utf8');
const out = template
  .replace('/*__LOGIC__*/', () => logic)
  .replace('/*__AUDIO__*/', () => audio)
  .replace('/*__UI__*/', () => ui);
const dest = path.join(root, 'guandan.html');
fs.writeFileSync(dest, out);
console.log(`built ${path.relative(process.cwd(), dest)} (${(Buffer.byteLength(out) / 1024).toFixed(1)} kB)`);
