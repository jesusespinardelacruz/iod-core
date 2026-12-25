import assert from 'node:assert/strict';
import { readdir, readFile, stat } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { BUSINESS_TYPES, BRAND } from '../src/shared/brand.js';
import { RESET_CONFIRMATION } from '../src/shared/constants.js';
import { SERVICE_CATALOG } from '../src/shared/catalog.js';
import { emptyWorkspace } from '../src/server/workspace.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const errors = [];

async function walk(path) {
  const entries = await readdir(path, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const child = resolve(path, entry.name);
    if (entry.isDirectory()) files.push(...await walk(child));
    else files.push(child);
  }
  return files;
}

const codeFiles = [resolve(ROOT, 'server.mjs'), ...await walk(resolve(ROOT, 'src')), ...await walk(resolve(ROOT, 'scripts')), ...await walk(resolve(ROOT, 'test'))]
  .filter((path) => /\.(?:m?js)$/.test(path));
for (const path of codeFiles) {
  const result = spawnSync(process.execPath, ['--check', path], { encoding: 'utf8' });
  if (result.status !== 0) errors.push(`${relative(ROOT, path)}: ${result.stderr.trim()}`);
  const content = await readFile(path, 'utf8');
  if (/\s+$/m.test(content.split('\n').filter((line) => /[ \t]+$/.test(line)).join('\n'))) {
    errors.push(`${relative(ROOT, path)} contiene espacios al final de línea.`);
  }
}

assert.deepEqual(BUSINESS_TYPES, ['Hostelería', 'Turismo', 'Tienda Local', 'Negocio Local']);
assert.equal(RESET_CONFIRMATION, 'RESETEAR HORTELANO');
assert.equal(new Set(SERVICE_CATALOG.map((entry) => entry.id)).size, SERVICE_CATALOG.length);
assert.equal(BRAND.name, 'IOD CORE');
assert.equal(BRAND.subtitle, 'Management Platform');
assert.equal(BRAND.colors.graphite, '#202124');
assert.equal(BRAND.colors.charcoal, '#303236');
assert.equal(BRAND.colors.offWhite, '#F7F6F3');
assert.equal(BRAND.colors.pureWhite, '#FFFFFF');
assert.equal(BRAND.colors.softGrey, '#E3E2DE');
assert.equal(BRAND.colors.mutedGrey, '#74777C');
assert.equal(BRAND.colors.terracotta, '#C17154');
assert.equal(BRAND.colors.deepTerracotta, '#A65339');
assert.equal(BRAND.fonts.heading, 'Manrope, "Segoe UI", Tahoma, Arial, sans-serif');

function relativeLuminance(hex) {
  const channels = hex.slice(1).match(/../g).map((value) => Number.parseInt(value, 16) / 255);
  const linear = channels.map((value) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function contrastRatio(foreground, background) {
  const left = relativeLuminance(foreground);
  const right = relativeLuminance(background);
  return (Math.max(left, right) + 0.05) / (Math.min(left, right) + 0.05);
}

for (const [label, foreground, background, minimum] of [
  ['texto secundario sobre blanco roto', BRAND.colors.muted, BRAND.colors.offWhite, 4.5],
  ['grafito sobre blanco roto', BRAND.colors.graphite, BRAND.colors.offWhite, 4.5],
  ['blanco sobre grafito', BRAND.colors.pureWhite, BRAND.colors.graphite, 4.5],
  ['blanco sobre carbón', BRAND.colors.pureWhite, BRAND.colors.charcoal, 4.5],
  ['blanco sobre terracota profundo', BRAND.colors.pureWhite, BRAND.colors.deepTerracotta, 4.5],
  ['terracota profundo sobre blanco roto', BRAND.colors.deepTerracotta, BRAND.colors.offWhite, 4.5],
  ['texto principal sobre blanco', BRAND.colors.ink, BRAND.colors.pureWhite, 4.5]
]) {
  const ratio = contrastRatio(foreground, background);
  if (ratio < minimum) errors.push(`Contraste insuficiente en ${label}: ${ratio.toFixed(2)}:1.`);
}

const css = await readFile(resolve(ROOT, 'src/client/styles.css'), 'utf8');
for (const expected of [':focus-visible', 'object-fit: contain', '.priority-alta', '.priority-media', '.priority-baja', '@media (max-width: 680px)']) {
  if (!css.includes(expected)) errors.push(`Falta en CSS: ${expected}`);
}
const iconNames = ['ajustes', 'advertencia', 'clientes', 'datos', 'documentacion', 'euro', 'inicio', 'proyectos', 'tareas'];
for (const name of iconNames) {
  const svgPath = resolve(ROOT, `src/client/icons/${name}.svg`);
  const pngPath = resolve(ROOT, `src/client/icons/${name}.png`);
  try {
    const svg = await readFile(svgPath, 'utf8');
    if (!svg.includes('<svg') || !svg.includes('<path')) errors.push(`El icono ${name}.svg no contiene un SVG válido.`);
    continue;
  } catch {}
  try {
    const png = await readFile(pngPath);
    if (png.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') errors.push(`El icono ${name}.png no contiene un PNG válido.`);
  } catch {
    errors.push(`Falta el icono de interfaz: src/client/icons/${name}.svg o src/client/icons/${name}.png`);
  }
}
const indexTemplate = await readFile(resolve(ROOT, 'src/client/index.template.html'), 'utf8');
if (!indexTemplate.includes('<title>IOD CORE — Management Platform</title>')) errors.push('El título HTML no corresponde a IOD CORE — Management Platform.');
if (!indexTemplate.includes('href="/assets/iod-logo-white.png?v=2" type="image/png"')) errors.push('El favicon no apunta al isotipo iod-logo-white.png de IOD CORE.');
if (!indexTemplate.includes('rel="apple-touch-icon" href="/assets/iod-logo.png?v=2"')) errors.push('El apple-touch-icon no apunta al isotipo iod-logo.png de IOD CORE.');
for (const assetName of ['iod.png', 'iod-black.png', 'iod-mng.png', 'iod-mng-black.png', 'iod-logo.png', 'iod-logo-white.png']) {
  const asset = await readFile(resolve(ROOT, `public/assets/${assetName}`));
  if (asset.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') errors.push(`El logotipo ${assetName} no es un PNG válido.`);
}

const app = await readFile(resolve(ROOT, 'src/client/app.js'), 'utf8');
if (!app.includes("pathname === '/' || pathname === '/resumen'")) errors.push('Falta el alias técnico /resumen → /inicio.');
if (/(>Resumen<|['\"]Resumen['\"])/.test(app)) errors.push('Queda una etiqueta visible “Resumen”.');
if (!app.includes("title: 'CLIENTES'")) errors.push('La cabecera CLIENTES no está en mayúsculas.');
if (!app.includes("title: 'PROYECTOS'")) errors.push('La cabecera PROYECTOS no está en mayúsculas.');

const logo = await readFile(resolve(ROOT, 'public/assets/iod-logo-white.png'));
if (logo.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') errors.push('El isotipo claro de IOD CORE no es un PNG válido.');
const width = logo.readUInt32BE(16);
const height = logo.readUInt32BE(20);
if (width <= 0 || height <= 0) errors.push(`El isotipo claro tiene dimensiones inválidas (${width}×${height}).`);

const workspace = emptyWorkspace();
for (const key of ['clients', 'projects', 'tasks', 'documents', 'budgetLines', 'quotes', 'quoteVersions', 'quoteLines', 'notificationStates']) {
  if (!Array.isArray(workspace[key]) || workspace[key].length !== 0) errors.push(`El workspace inicial debe crear ${key} vacío.`);
}
if (workspace.demo !== false) errors.push('El workspace inicial debe contener demo=false.');
if (!workspace.businessProfile || typeof workspace.businessProfile !== 'object') errors.push('El workspace inicial debe contener businessProfile.');
if (!workspace.quoteSequences || typeof workspace.quoteSequences !== 'object') errors.push('El workspace inicial debe contener quoteSequences.');

if (errors.length) {
  console.error(errors.map((error) => `- ${error}`).join('\n'));
  process.exit(1);
}
console.log(`Lint estático superado: ${codeFiles.length} archivos JavaScript verificados.`);
