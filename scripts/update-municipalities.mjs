import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { MunicipalityDirectory } from '../src/server/municipalities.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const cacheFile = resolve(process.env.MUNICIPALITIES_CACHE_FILE || `${ROOT}/data/reference/municipalities-ine-2026.json`);
const directory = new MunicipalityDirectory({ cacheFile });
const records = await directory.update();
console.log(`Municipios INE sincronizados: ${records.length}`);
console.log(cacheFile);
