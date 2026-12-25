import { inflateRawSync } from 'node:zlib';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { normalizeSearch } from '../shared/text.js';

export const INE_MUNICIPALITIES_URL = 'https://ine.es/daco/daco42/codmun/26codmun.xlsx';
export const INE_REFERENCE_DATE = '2026-01-01';
export const INE_PUBLISHED_DATE = '2026-02-04';
export const INE_MODIFICATIONS_URL = 'https://ine.es/daco/daco42/codmun/codmun_anual.htm';

export const PROVINCES = Object.freeze({
  '01': 'Araba/Álava', '02': 'Albacete', '03': 'Alicante/Alacant', '04': 'Almería',
  '05': 'Ávila', '06': 'Badajoz', '07': 'Illes Balears', '08': 'Barcelona',
  '09': 'Burgos', '10': 'Cáceres', '11': 'Cádiz', '12': 'Castellón/Castelló',
  '13': 'Ciudad Real', '14': 'Córdoba', '15': 'Coruña, A', '16': 'Cuenca',
  '17': 'Girona', '18': 'Granada', '19': 'Guadalajara', '20': 'Gipuzkoa',
  '21': 'Huelva', '22': 'Huesca', '23': 'Jaén', '24': 'León',
  '25': 'Lleida', '26': 'Rioja, La', '27': 'Lugo', '28': 'Madrid',
  '29': 'Málaga', '30': 'Murcia', '31': 'Navarra', '32': 'Ourense',
  '33': 'Asturias', '34': 'Palencia', '35': 'Palmas, Las', '36': 'Pontevedra',
  '37': 'Salamanca', '38': 'Santa Cruz de Tenerife', '39': 'Cantabria', '40': 'Segovia',
  '41': 'Sevilla', '42': 'Soria', '43': 'Tarragona', '44': 'Teruel',
  '45': 'Toledo', '46': 'Valencia/València', '47': 'Valladolid', '48': 'Bizkaia',
  '49': 'Zamora', '50': 'Zaragoza', '51': 'Ceuta', '52': 'Melilla'
});

// Cambios de denominación publicados por el INE durante 2026. Se aplican
// sobre la relación anual sin cambiar el código estable del municipio.
const NAME_OVERRIDES_2026 = Object.freeze({
  '15071': 'Porto do Son, O',
  '15902': 'Oza Cesuras',
  '27002': 'Alfoz do Castrodouro',
  '27053': 'Ribeira de Piquín, A',
  '27044': 'Pastoriza',
  '32023': 'Castro de Caldelas, O',
  '32071': 'Riós, O',
  '36007': 'Campo Lameiro, O',
  '36008': 'Cangas de Morrazo',
  '36009': 'Caniza, A',
  '36902': 'Cerdedo Cotobade',
  '36031': 'Mondariz Balneario',
  '46210': 'Ràfol de Salem, el'
});

function decodeXml(value) {
  return String(value ?? '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(Number.parseInt(code, 16)))
    .replace(/&amp;/g, '&');
}

function findEndOfCentralDirectory(buffer) {
  const minimum = Math.max(0, buffer.length - 65_557);
  for (let offset = buffer.length - 22; offset >= minimum; offset -= 1) {
    if (buffer.readUInt32LE(offset) === 0x06054b50) return offset;
  }
  throw new Error('El XLSX del INE no contiene un directorio ZIP válido.');
}

export function unzipEntries(buffer) {
  const eocd = findEndOfCentralDirectory(buffer);
  const entriesTotal = buffer.readUInt16LE(eocd + 10);
  let offset = buffer.readUInt32LE(eocd + 16);
  const entries = new Map();

  for (let index = 0; index < entriesTotal; index += 1) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) {
      throw new Error('El directorio central del XLSX está dañado.');
    }
    const method = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const uncompressedSize = buffer.readUInt32LE(offset + 24);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localOffset = buffer.readUInt32LE(offset + 42);
    const name = buffer.subarray(offset + 46, offset + 46 + nameLength).toString('utf8');

    if (buffer.readUInt32LE(localOffset) !== 0x04034b50) {
      throw new Error(`La entrada ${name} del XLSX no tiene cabecera local válida.`);
    }
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const compressed = buffer.subarray(dataStart, dataStart + compressedSize);
    let data;
    if (method === 0) data = Buffer.from(compressed);
    else if (method === 8) data = inflateRawSync(compressed);
    else throw new Error(`Método de compresión ZIP no compatible (${method}) en ${name}.`);
    if (uncompressedSize && data.length !== uncompressedSize) {
      throw new Error(`Tamaño inesperado al descomprimir ${name}.`);
    }
    entries.set(name, data);
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

function parseSharedStrings(xml) {
  const strings = [];
  for (const match of xml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)) {
    const pieces = [...match[1].matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((part) => decodeXml(part[1]));
    strings.push(pieces.join(''));
  }
  return strings;
}

function columnIndex(reference) {
  const letters = String(reference || '').match(/^[A-Z]+/i)?.[0]?.toUpperCase() || '';
  let index = 0;
  for (const letter of letters) index = index * 26 + letter.charCodeAt(0) - 64;
  return Math.max(0, index - 1);
}

function parseSheetRows(xml, sharedStrings) {
  const rows = [];
  for (const rowMatch of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const row = [];
    for (const cellMatch of rowMatch[1].matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)) {
      const attributes = cellMatch[1];
      const content = cellMatch[2];
      const reference = attributes.match(/\br="([^"]+)"/)?.[1] || '';
      const type = attributes.match(/\bt="([^"]+)"/)?.[1] || '';
      const rawValue = content.match(/<v\b[^>]*>([\s\S]*?)<\/v>/)?.[1];
      const inline = content.match(/<t\b[^>]*>([\s\S]*?)<\/t>/)?.[1];
      let value = '';
      if (type === 's' && rawValue !== undefined) value = sharedStrings[Number(rawValue)] ?? '';
      else if (type === 'inlineStr' && inline !== undefined) value = decodeXml(inline);
      else if (rawValue !== undefined) value = decodeXml(rawValue);
      row[columnIndex(reference)] = value;
    }
    rows.push(row);
  }
  return rows;
}

function selectWorksheets(entries) {
  const names = [...entries.keys()].filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/.test(name));
  if (!names.length) throw new Error('El XLSX del INE no contiene hojas de cálculo.');
  return names
    .sort((left, right) => {
      const leftNumber = Number(left.match(/sheet(\d+)\.xml$/)?.[1] || 0);
      const rightNumber = Number(right.match(/sheet(\d+)\.xml$/)?.[1] || 0);
      return leftNumber - rightNumber;
    })
    .map((name) => ({ name, xml: entries.get(name).toString('utf8') }));
}

function normalHeader(value) {
  return normalizeSearch(value).replace(/[^a-z0-9]/g, '');
}

function findHeaderIndexes(rows) {
  for (let rowIndex = 0; rowIndex < Math.min(rows.length, 25); rowIndex += 1) {
    const map = new Map(rows[rowIndex].map((value, index) => [normalHeader(value), index]));
    const province = map.get('cpro');
    const municipality = map.get('cmun');
    const name = map.get('nombre') ?? map.get('denominacion');
    const control = map.get('dc') ?? map.get('digito') ?? map.get('control');
    if (province !== undefined && municipality !== undefined && name !== undefined) {
      return { rowIndex, province, municipality, control, name };
    }
  }
  throw new Error('No se han encontrado las columnas CPRO, CMUN y NOMBRE en el XLSX del INE.');
}

export function parseIneMunicipalitiesXlsx(buffer, options = {}) {
  const entries = unzipEntries(buffer);
  const sharedXml = entries.get('xl/sharedStrings.xml')?.toString('utf8') || '';
  const sharedStrings = parseSharedStrings(sharedXml);
  const municipalities = [];
  const seen = new Set();
  let parsedSheets = 0;

  // El libro anual del INE distribuye los municipios en varias hojas (por provincia).
  // La versión anterior escogía únicamente la hoja XML de mayor tamaño; en 2026 esa
  // hoja contiene 371 municipios, por lo que se descartaba el resto de España.
  for (const worksheet of selectWorksheets(entries)) {
    const rows = parseSheetRows(worksheet.xml, sharedStrings);
    let headers;
    try {
      headers = findHeaderIndexes(rows);
    } catch {
      // El libro puede incluir hojas auxiliares sin la tabla CPRO/CMUN/NOMBRE.
      continue;
    }
    parsedSheets += 1;

    for (const row of rows.slice(headers.rowIndex + 1)) {
      const provinceCode = String(row[headers.province] ?? '').replace(/\D/g, '').padStart(2, '0').slice(-2);
      let municipalityCode = String(row[headers.municipality] ?? '').replace(/\D/g, '');
      let controlDigit = headers.control === undefined ? '' : String(row[headers.control] ?? '').replace(/\D/g, '');
      const rawName = String(row[headers.name] ?? '').trim();
      if (!rawName || !PROVINCES[provinceCode] || !municipalityCode) continue;
      if (!controlDigit && municipalityCode.length === 4) {
        controlDigit = municipalityCode.slice(-1);
        municipalityCode = municipalityCode.slice(0, -1);
      }
      municipalityCode = municipalityCode.padStart(3, '0').slice(-3);
      controlDigit = controlDigit.slice(0, 1);
      const id = `${provinceCode}${municipalityCode}`;
      if (seen.has(id)) continue;
      seen.add(id);
      const name = NAME_OVERRIDES_2026[id] || rawName;
      municipalities.push({
        id,
        controlDigit: controlDigit || null,
        name,
        provinceCode,
        province: PROVINCES[provinceCode],
        displayName: `${name} — ${PROVINCES[provinceCode]}`,
        search: normalizeSearch(`${name} ${PROVINCES[provinceCode]}`)
      });
    }
  }

  if (!parsedSheets) {
    throw new Error('No se ha encontrado ninguna hoja municipal con las columnas CPRO, CMUN y NOMBRE en el XLSX del INE.');
  }

  municipalities.sort((left, right) => left.name.localeCompare(right.name, 'es') || left.province.localeCompare(right.province, 'es'));
  const minimum = options.allowSmallData ? 1 : 8_000;
  if (municipalities.length < minimum) {
    throw new Error(`La relación del INE parece incompleta: solo contiene ${municipalities.length} municipios (${parsedSheets} hojas municipales procesadas).`);
  }
  return municipalities;
}

async function atomicJsonWrite(filePath, value) {
  await mkdir(dirname(filePath), { recursive: true });
  const temporary = `${filePath}.tmp`;
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  await rename(temporary, filePath);
}

async function downloadBuffer(url, timeoutMs = 30_000) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'Hortelano-Gestion/2.0 (municipios INE)' }
    });
    if (!response.ok) throw new Error(`INE respondió ${response.status}.`);
    return Buffer.from(await response.arrayBuffer());
  } finally {
    clearTimeout(timeout);
  }
}

export class MunicipalityDirectory {
  constructor(options = {}) {
    this.cacheFile = resolve(options.cacheFile || 'data/reference/municipalities-ine-2026.json');
    this.sourceUrl = options.sourceUrl || INE_MUNICIPALITIES_URL;
    this.allowSmallData = Boolean(options.allowSmallData);
    this.records = null;
    this.metadata = null;
    this.loading = null;
  }

  async loadFromCache() {
    const payload = JSON.parse(await readFile(this.cacheFile, 'utf8'));
    if (!Array.isArray(payload.municipalities)) throw new Error('La caché de municipios no tiene el formato esperado.');
    if (!this.allowSmallData && payload.municipalities.length < 8_000) throw new Error('La caché de municipios está incompleta.');
    this.records = payload.municipalities.map((entry) => ({
      ...entry,
      displayName: entry.displayName || `${entry.name} — ${entry.province}`,
      search: entry.search || normalizeSearch(`${entry.name} ${entry.province}`)
    }));
    this.metadata = payload.metadata || {};
    return this.records;
  }

  async update() {
    const buffer = await downloadBuffer(this.sourceUrl);
    const municipalities = parseIneMunicipalitiesXlsx(buffer, { allowSmallData: this.allowSmallData });
    const payload = {
      metadata: {
        source: 'Instituto Nacional de Estadística (INE), Relación de municipios y sus códigos por provincias',
        sourceUrl: this.sourceUrl,
        modificationsUrl: INE_MODIFICATIONS_URL,
        referenceDate: INE_REFERENCE_DATE,
        publishedDate: INE_PUBLISHED_DATE,
        synchronizedAt: new Date().toISOString(),
        recordCount: municipalities.length,
        stableIdentifier: 'Código INE de cinco dígitos'
      },
      municipalities: municipalities.map(({ search, ...entry }) => entry)
    };
    await atomicJsonWrite(this.cacheFile, payload);
    this.records = municipalities;
    this.metadata = payload.metadata;
    return municipalities;
  }

  async ensureLoaded() {
    if (this.records) return this.records;
    if (!this.loading) {
      this.loading = this.loadFromCache().catch(() => this.update()).finally(() => {
        this.loading = null;
      });
    }
    return this.loading;
  }

  async search(query, limit = 20) {
    const needle = normalizeSearch(query);
    if (needle.length < 2) return [];
    const records = await this.ensureLoaded();
    const capped = Math.max(1, Math.min(Number(limit) || 20, 50));
    return records
      .map((record) => {
        const name = normalizeSearch(record.name);
        const province = normalizeSearch(record.province);
        let score = 100;
        if (name === needle) score = 0;
        else if (name.startsWith(needle)) score = 1;
        else if (name.split(/\s+/).some((word) => word.startsWith(needle))) score = 2;
        else if (name.includes(needle)) score = 3;
        else if (province.startsWith(needle)) score = 4;
        else if ((record.search || `${name} ${province}`).includes(needle)) score = 5;
        return { record, score };
      })
      .filter((entry) => entry.score < 100)
      .sort((left, right) => left.score - right.score || left.record.name.localeCompare(right.record.name, 'es'))
      .slice(0, capped)
      .map(({ record }) => {
        const { search, ...publicRecord } = record;
        return publicRecord;
      });
  }

  status() {
    return {
      loaded: Boolean(this.records),
      count: this.records?.length || this.metadata?.recordCount || null,
      cacheFile: this.cacheFile,
      sourceUrl: this.sourceUrl,
      referenceDate: this.metadata?.referenceDate || INE_REFERENCE_DATE,
      synchronizedAt: this.metadata?.synchronizedAt || null
    };
  }
}
