import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BRAND } from '../src/shared/brand.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const publicDir = resolve(ROOT, 'public');

async function copy(source, destination) {
  await mkdir(dirname(destination), { recursive: true });
  await cp(source, destination, { recursive: true, force: true });
}

await rm(resolve(publicDir, 'client'), { recursive: true, force: true });
await rm(resolve(publicDir, 'shared'), { recursive: true, force: true });
await copy(resolve(ROOT, 'src/client'), resolve(publicDir, 'client'));
await copy(resolve(ROOT, 'src/shared'), resolve(publicDir, 'shared'));

const cssSource = await readFile(resolve(ROOT, 'src/client/styles.css'), 'utf8');
const colorVariables = Object.entries(BRAND.colors)
  .map(([name, value]) => `  --brand-${name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}: ${value};`)
  .join('\n');
const variables = `:root {\n${colorVariables}\n  --font-heading: ${BRAND.fonts.heading};\n  --font-body: ${BRAND.fonts.body};\n}\n\n`;
await writeFile(resolve(publicDir, 'styles.css'), `${variables}${cssSource}`, 'utf8');
const indexTemplate = await readFile(resolve(ROOT, 'src/client/index.template.html'), 'utf8');
await writeFile(resolve(publicDir, 'index.html'), indexTemplate.replace('__THEME_COLOR__', BRAND.colors.forest), 'utf8');
console.log('Frontend generado en public/.');
