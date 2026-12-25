import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { MunicipalityDirectory, parseIneMunicipalitiesXlsx } from '../src/server/municipalities.js';

test('el parser del XLSX oficial construye códigos estables y aplica denominaciones 2026', async () => {
  const buffer = await readFile(new URL('./fixtures/ine-sample.xlsx', import.meta.url));
  const records = parseIneMunicipalitiesXlsx(buffer, { allowSmallData: true });
  assert.deepEqual(records.map((entry) => entry.id), ['21004', '21007', '36009', '46210']);
  assert.equal(records.find((entry) => entry.id === '36009').name, 'Caniza, A');
  assert.equal(records.find((entry) => entry.id === '46210').name, 'Ràfol de Salem, el');
  assert.equal(records.find((entry) => entry.id === '21007').displayName, 'Aracena — Huelva');
});

test('la búsqueda desde caché es eficiente, ignora tildes y muestra provincia', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'hortelano-municipios-'));
  const cacheFile = join(dir, 'municipalities.json');
  await writeFile(cacheFile, JSON.stringify({
    metadata: { recordCount: 3, referenceDate: '2026-01-01' },
    municipalities: [
      { id: '21007', controlDigit: '6', name: 'Aracena', provinceCode: '21', province: 'Huelva' },
      { id: '21004', controlDigit: '7', name: 'Almonaster la Real', provinceCode: '21', province: 'Huelva' },
      { id: '03014', controlDigit: '9', name: 'Alicante/Alacant', provinceCode: '03', province: 'Alicante/Alacant' }
    ]
  }));
  const directory = new MunicipalityDirectory({ cacheFile, allowSmallData: true });
  const results = await directory.search('alacan', 10);
  assert.equal(results[0].id, '03014');
  assert.equal(results[0].displayName, 'Alicante/Alacant — Alicante/Alacant');
  assert.equal((await directory.search('a', 10)).length, 0);
});
