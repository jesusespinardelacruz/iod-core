import { copyFile, mkdir, readFile, readdir, rename, rm, rmdir, stat, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join, resolve, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { BUSINESS_TYPES, CLIENT_STATUSES, PROJECT_STATUSES, TASK_PRIORITIES, TASK_STATUSES } from '../shared/brand.js';
import { catalogItemById } from '../shared/catalog.js';
import { cleanText } from '../shared/text.js';
import { RESET_CONFIRMATION, WORKSPACE_SCHEMA_VERSION } from '../shared/constants.js';
import { ISSUER_LOGO_MAX_BYTES, ISSUER_LOGO_MIMES, emptyIssuerProfile, normalizeIssuerProfile } from '../shared/issuer.js';
import {
  defaultBusinessProfile,
  nextQuoteNumber,
  normalizeQuote,
  normalizeQuoteLine,
  normalizeQuoteVersion,
  QUOTE_STATUSES,
  QUOTE_TRANSITIONS,
  canTransitionQuoteVersion,
  assertQuoteVersionTransition,
  REVISION_SOURCE_STATUSES,
  canReviseQuoteVersion,
  assertQuoteVersionRevisable,
  DEFAULT_VAT_RATE,
  DEFAULT_WITHHOLDING_RATE,
  WITHHOLDING_PRESETS,
  createIssuerSnapshot,
  createClientSnapshot,
  formatQuoteNumber,
  parseQuoteNumber,
  calculateQuoteLineTotal,
  calculateQuoteVersionTotals,
  isQuoteVersionEditable,
  assertQuoteVersionEditable,
  updateDraftQuoteVersion,
  freezeQuoteVersion,
  transitionQuoteVersion,
  transitionQuote,
  sendQuote,
  acceptQuote,
  rejectQuote,
  createQuoteRevision,
  createQuoteWithDraftVersion
} from '../shared/quotes.js';

export {
  RESET_CONFIRMATION,
  WORKSPACE_SCHEMA_VERSION,
  defaultBusinessProfile,
  nextQuoteNumber,
  normalizeQuote,
  normalizeQuoteLine,
  normalizeQuoteVersion,
  QUOTE_STATUSES,
  QUOTE_TRANSITIONS,
  canTransitionQuoteVersion,
  assertQuoteVersionTransition,
  REVISION_SOURCE_STATUSES,
  canReviseQuoteVersion,
  assertQuoteVersionRevisable,
  DEFAULT_VAT_RATE,
  DEFAULT_WITHHOLDING_RATE,
  WITHHOLDING_PRESETS,
  createIssuerSnapshot,
  createClientSnapshot,
  formatQuoteNumber,
  parseQuoteNumber,
  calculateQuoteLineTotal,
  calculateQuoteVersionTotals,
  isQuoteVersionEditable,
  assertQuoteVersionEditable,
  updateDraftQuoteVersion,
  freezeQuoteVersion,
  transitionQuoteVersion,
  transitionQuote,
  sendQuote,
  acceptQuote,
  rejectQuote,
  createQuoteRevision,
  createQuoteWithDraftVersion
};

export function nowIso() {
  return new Date().toISOString();
}

export function makeId(prefix) {
  return `${prefix}_${randomUUID()}`;
}

export function nullableText(value) {
  const text = cleanText(value);
  return text || null;
}

export function normalizeDate(value) {
  const text = cleanText(value);
  if (!text) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    const error = new Error('La fecha debe tener el formato AAAA-MM-DD.');
    error.statusCode = 400;
    throw error;
  }
  return text;
}

export function parseMoneyToCents(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number' && Number.isFinite(value)) return Math.round(value);
  const normalized = String(value).trim().replace(/\s/g, '').replace(',', '.');
  const amount = Number(normalized);
  if (!Number.isFinite(amount)) return null;
  return Math.round(amount * 100);
}

function array(value) {
  return Array.isArray(value) ? value : [];
}

export function defaultPreferences() {
  return {
    chartPeriod: 'months',
    chartGroupBy: 'type',
    chartTypeFilter: 'all',
    chartLocalityFilter: 'all',
    clientSortKey: 'createdAt',
    clientSortDirection: 'desc'
  };
}

export function emptyWorkspace(user = null) {
  return {
    schemaVersion: WORKSPACE_SCHEMA_VERSION,
    user: user && typeof user === 'object'
      ? { name: cleanText(user.name, 'Hortelano Digital'), email: cleanText(user.email) }
      : { name: 'Hortelano Digital', email: '' },
    businessProfile: defaultBusinessProfile(),
    issuerProfile: emptyIssuerProfile(),
    clients: [],
    projects: [],
    tasks: [],
    documents: [],
    budgetLines: [],
    quotes: [],
    quoteVersions: [],
    quoteLines: [],
    quoteSequences: {},
    notificationStates: [],
    preferences: defaultPreferences(),
    demo: false
  };
}

export function normalizeWorkspace(value) {
  const source = value && typeof value === 'object' ? value : {};
  const result = emptyWorkspace(source.user);
  result.schemaVersion = WORKSPACE_SCHEMA_VERSION;
  result.businessProfile = defaultBusinessProfile(source.businessProfile);
  result.issuerProfile = normalizeIssuerProfile(source.issuerProfile);
  result.clients = array(source.clients).map((client) => {
    const localityName = nullableText(client.localityName) || nullableText(client.city);
    return {
      ...client,
      taxId: cleanText(client.taxId),
      address: cleanText(client.address),
      postalCode: cleanText(client.postalCode),
      localityId: nullableText(client.localityId),
      localityName,
      provinceCode: nullableText(client.provinceCode),
      province: nullableText(client.province),
      city: localityName || '',
      createdAt: cleanText(client.createdAt, nowIso())
    };
  });
  result.projects = array(source.projects).map((project) => ({
    ...project,
    budgetCents: Number.isFinite(Number(project.budgetCents)) ? Math.round(Number(project.budgetCents)) : 0,
    progress: Math.min(100, Math.max(0, Number(project.progress) || 0)),
    createdAt: cleanText(project.createdAt, nowIso())
  }));
  result.tasks = array(source.tasks).map((task) => ({ ...task, createdAt: cleanText(task.createdAt, nowIso()) }));
  result.documents = array(source.documents).map((document) => ({ ...document, createdAt: cleanText(document.createdAt, nowIso()) }));
  result.budgetLines = array(source.budgetLines).map((line, index) => ({
    ...line,
    basePriceCents: line.basePriceCents === null || line.basePriceCents === undefined
      ? null
      : Math.round(Number(line.basePriceCents) || 0),
    agreedPriceCents: Math.round(Number(line.agreedPriceCents) || 0),
    sortOrder: Number.isFinite(Number(line.sortOrder)) ? Number(line.sortOrder) : index,
    createdAt: cleanText(line.createdAt, nowIso())
  }));
  result.quoteLines = array(source.quoteLines).map((line) => normalizeQuoteLine(line));
  result.quoteVersions = array(source.quoteVersions).map((version) => normalizeQuoteVersion(version, result.quoteLines));
  result.quotes = array(source.quotes).map((quote) => {
    const currentVer = result.quoteVersions.find((v) => v.quoteId === quote.id && v.version === quote.currentVersion);
    return normalizeQuote(quote, currentVer);
  });
  result.quoteSequences = (source.quoteSequences && typeof source.quoteSequences === 'object' && !Array.isArray(source.quoteSequences))
    ? { ...source.quoteSequences }
    : {};
  for (const quote of result.quotes) {
    const match = String(quote.number || '').match(/^PRE-(\d{4})-(\d+)$/);
    if (match) {
      const y = match[1];
      const seq = Number(match[2]);
      if (!result.quoteSequences[y] || result.quoteSequences[y] < seq) {
        result.quoteSequences[y] = seq;
      }
    }
  }
  result.notificationStates = array(source.notificationStates).map((state) => ({
    ...state,
    seenAt: nullableText(state.seenAt),
    readAt: nullableText(state.readAt),
    dismissedAt: nullableText(state.dismissedAt)
  }));
  result.preferences = { ...defaultPreferences(), ...(source.preferences && typeof source.preferences === 'object' ? source.preferences : {}) };
  result.demo = false;
  synchronizeProjectBudgets(result);
  return result;
}

export function synchronizeProjectBudgets(workspace) {
  for (const project of workspace.projects || []) {
    const lines = (workspace.budgetLines || []).filter((line) => line.projectId === project.id);
    if (!lines.length) continue; // Compatibilidad con proyectos antiguos de servicio único.
    project.budgetCents = lines.reduce((sum, line) => sum + (Number(line.agreedPriceCents) || 0), 0);
    project.service = lines.map((line) => line.name).filter(Boolean).join(', ');
  }
  return workspace;
}

export function ownerIdFor(workspace) {
  for (const key of ['clients', 'projects', 'tasks', 'documents', 'budgetLines', 'quotes', 'quoteVersions', 'quoteLines', 'notificationStates']) {
    const found = workspace[key]?.find((item) => item?.ownerId)?.ownerId;
    if (found) return found;
  }
  return 'local-owner';
}

export function requireRecord(collection, id, label) {
  const record = collection.find((entry) => entry.id === id);
  if (!record) {
    const error = new Error(`${label} no encontrado.`);
    error.statusCode = 404;
    throw error;
  }
  return record;
}

export function assertClientProjectRelation(workspace, clientId, projectId) {
  const normalizedClientId = nullableText(clientId);
  const normalizedProjectId = nullableText(projectId);

  if (normalizedProjectId) {
    if (!normalizedClientId) {
      const error = new Error('Debes indicar el cliente asociado al proyecto.');
      error.statusCode = 400;
      throw error;
    }
    const client = requireRecord(workspace.clients, normalizedClientId, 'Cliente');
    const project = requireRecord(workspace.projects, normalizedProjectId, 'Proyecto');
    if (project.clientId !== normalizedClientId) {
      const error = new Error('El proyecto seleccionado no pertenece al cliente indicado.');
      error.statusCode = 400;
      throw error;
    }
    return { client, project };
  }

  const client = normalizedClientId
    ? requireRecord(workspace.clients, normalizedClientId, 'Cliente')
    : null;
  return { client, project: null };
}

export function assertProjectClientChangeAllowed(workspace, projectId) {
  const tasks = (workspace.tasks || []).filter((task) => task.projectId === projectId).length;
  const documents = (workspace.documents || []).filter((document) => document.projectId === projectId).length;
  const quotes = (workspace.quotes || []).filter((quote) => quote.projectId === projectId).length;

  if (tasks || documents || quotes) {
    const parts = [];
    if (tasks) parts.push(`${tasks} ${tasks === 1 ? 'tarea' : 'tareas'}`);
    if (documents) parts.push(`${documents} ${documents === 1 ? 'documento' : 'documentos'}`);
    if (quotes) parts.push(`${quotes} ${quotes === 1 ? 'presupuesto' : 'presupuestos'}`);
    const error = new Error(
      `No se puede cambiar el cliente de este proyecto porque tiene recursos vinculados (${parts.join(', ')}).`
    );
    error.statusCode = 409;
    error.details = { projectId, tasks, documents, quotes };
    throw error;
  }

  return { tasks: 0, documents: 0, quotes: 0 };
}

const DOCUMENT_FORMATS = new Map([
  ['application/pdf', { label: 'PDF', extensions: ['.pdf'] }],
  ['image/jpeg', { label: 'JPEG', extensions: ['.jpg', '.jpeg'] }],
  ['image/png', { label: 'PNG', extensions: ['.png'] }],
  ['image/webp', { label: 'WebP', extensions: ['.webp'] }]
]);

export function detectDocumentMimeFromBytes(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 3) return null;
  if (buffer.length >= 5 && buffer.subarray(0, 5).equals(Buffer.from('%PDF-'))) {
    return 'application/pdf';
  }
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    buffer.length >= 8
    && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return 'image/png';
  }
  if (
    buffer.length >= 12
    && buffer.subarray(0, 4).toString('ascii') === 'RIFF'
    && buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

export function validateUploadedDocumentFile({ name, type, size }, buffer, options = {}) {
  const maxBytes = Number(options.maxBytes) > 0 ? Number(options.maxBytes) : 10 * 1024 * 1024;
  const allowedMimes = Array.isArray(options.allowedMimes) ? options.allowedMimes : null;
  const allowedLabel = options.allowedLabel || 'PDF, JPG, PNG o WebP';
  const maxLabel = options.maxLabel || '10 MB';
  const declaredSize = Number(size);
  const actualLength = Buffer.isBuffer(buffer) ? buffer.length : 0;

  if (actualLength === 0 || declaredSize === 0) {
    const error = new Error('El archivo está vacío.');
    error.statusCode = 400;
    throw error;
  }
  if (actualLength > maxBytes || declaredSize > maxBytes) {
    const error = new Error(`El archivo supera el límite de ${maxLabel}.`);
    error.statusCode = 413;
    throw error;
  }

  const declaredMime = cleanText(type).toLowerCase();
  if (allowedMimes && !allowedMimes.includes(declaredMime)) {
    const error = new Error(`Formato no admitido. Usa ${allowedLabel}.`);
    error.statusCode = 400;
    throw error;
  }
  const format = DOCUMENT_FORMATS.get(declaredMime);
  if (!format) {
    const error = new Error(`Formato no admitido. Usa ${allowedLabel}.`);
    error.statusCode = 400;
    throw error;
  }

  const extension = extname(cleanText(name)).toLowerCase();
  if (!extension || !format.extensions.includes(extension)) {
    const error = new Error(`La extensión del archivo no coincide con el formato declarado (${format.label}).`);
    error.statusCode = 400;
    throw error;
  }

  const detectedMime = detectDocumentMimeFromBytes(buffer);
  if (!detectedMime || detectedMime !== declaredMime) {
    const error = new Error(`El contenido del archivo no corresponde a un ${format.label} válido.`);
    error.statusCode = 400;
    throw error;
  }

  return { mime: declaredMime, extension, size: actualLength };
}

export function validateIssuerLogoFile(file, buffer) {
  return validateUploadedDocumentFile(file, buffer, {
    maxBytes: ISSUER_LOGO_MAX_BYTES,
    allowedMimes: ISSUER_LOGO_MIMES,
    allowedLabel: 'PNG, JPG o WebP',
    maxLabel: '3 MB'
  });
}

export function safeDocumentFilename(name) {
  const cleaned = cleanText(name, 'documento')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 180);
  return cleaned || 'documento';
}

export function formatContentDisposition(filename, download = false) {
  const fallback = safeDocumentFilename(filename);
  const rawName = cleanText(filename, 'documento').replace(/[\r\n]+/g, ' ');
  const encoded = encodeURIComponent(rawName).replace(/['()*]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${download ? 'attachment' : 'inline'}; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

function resolveInsideDocumentDir(baseDir, entryName) {
  const name = cleanText(entryName);
  if (!name || name === '.' || name === '..' || /[\\/]/.test(name)) {
    return null;
  }
  const fullPath = resolve(baseDir, name);
  if (!fullPath.startsWith(`${baseDir}${sep}`)) {
    return null;
  }
  return fullPath;
}

export async function findLocalDocumentFile(documentDir, document) {
  const baseDir = resolve(documentDir);
  await mkdir(baseDir, { recursive: true });

  if (document?.localFilename) {
    const directPath = resolveInsideDocumentDir(baseDir, document.localFilename);
    if (!directPath) {
      const error = new Error('Ruta de archivo de documento no válida.');
      error.statusCode = 400;
      throw error;
    }
    try {
      const info = await stat(directPath);
      if (info.isFile()) return directPath;
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
    }
  }

  const documentId = cleanText(document?.id);
  if (!documentId || /[\\/]/.test(documentId)) return null;

  const entries = await readdir(baseDir);
  const prefix = `${documentId}-`;
  const matches = [];
  for (const entry of entries) {
    if (!entry.startsWith(prefix)) continue;
    const candidatePath = resolveInsideDocumentDir(baseDir, entry);
    if (!candidatePath) continue;
    try {
      const info = await stat(candidatePath);
      if (info.isFile()) matches.push(candidatePath);
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
    }
  }

  if (matches.length > 1) {
    const error = new Error('Se encontraron múltiples archivos físicos para este documento.');
    error.statusCode = 409;
    throw error;
  }

  return matches[0] || null;
}

export async function recoverStagedDocumentDeletions(store) {
  const stagingDir = resolve(dirname(store.documentDir), '.delete-staging');
  const report = { restored: [], cleaned: [], skipped: [] };
  let entries;
  try {
    entries = await readdir(stagingDir);
  } catch (error) {
    if (error?.code === 'ENOENT') return report;
    throw error;
  }
  if (!entries.length) {
    await rmdir(stagingDir).catch(() => {});
    return report;
  }

  const workspace = await store.load();
  const existingDocIds = new Set((workspace.documents || []).map((doc) => doc.id));
  const claimedFiles = new Set();
  const metaFiles = entries.filter((name) => name.endsWith('.meta.json'));

  for (const metaName of metaFiles) {
    const metaPath = join(stagingDir, metaName);
    let meta;
    try {
      meta = JSON.parse(await readFile(metaPath, 'utf8'));
    } catch {
      report.skipped.push({ file: metaName, reason: 'Manifiesto corrupto o ilegible.' });
      claimedFiles.add(metaName);
      continue;
    }

    const documentId = cleanText(meta?.documentId);
    const originalFilename = cleanText(meta?.originalFilename);
    const stagedFilename = cleanText(meta?.stagedFilename);
    const targetPath = resolveInsideDocumentDir(resolve(store.documentDir), originalFilename);
    const stagedPath = resolveInsideDocumentDir(stagingDir, stagedFilename);

    if (!documentId || !targetPath || !stagedPath || basename(stagedFilename) !== stagedFilename) {
      report.skipped.push({ file: metaName, reason: 'Metadatos de recuperación inválidos o fuera del directorio permitido.' });
      claimedFiles.add(metaName);
      if (stagedFilename) claimedFiles.add(stagedFilename);
      continue;
    }

    claimedFiles.add(metaName);
    claimedFiles.add(stagedFilename);

    let stagedExists = false;
    try {
      stagedExists = (await stat(stagedPath)).isFile();
    } catch (error) {
      if (error?.code !== 'ENOENT') {
        report.skipped.push({ file: stagedFilename, reason: `No se pudo inspeccionar el archivo en cuarentena: ${error.message}` });
        continue;
      }
    }

    if (!stagedExists) {
      // Operación interrumpida antes del traslado o ya completada: limpiar solo el manifiesto.
      await unlink(metaPath).catch((err) => {
        if (err?.code !== 'ENOENT') throw err;
      });
      report.cleaned.push(metaName);
      continue;
    }

    if (existingDocIds.has(documentId)) {
      // Escenario A: el registro aún existe en workspace.json -> restaurar si el destino está libre.
      const destinationOccupied = await exists(targetPath);
      if (destinationOccupied) {
        report.skipped.push({
          file: stagedFilename,
          reason: `Destino ${originalFilename} ya existe; no se sobrescribe ni elimina.`
        });
        continue;
      }
      await mkdir(store.documentDir, { recursive: true });
      await rename(stagedPath, targetPath);
      await unlink(metaPath).catch((err) => {
        if (err?.code !== 'ENOENT') throw err;
      });
      report.restored.push({ documentId, file: originalFilename });
    } else {
      // Escenario B: el registro ya fue eliminado de workspace.json -> finalizar borrado de cuarentena.
      await unlink(stagedPath).catch((err) => {
        if (err?.code !== 'ENOENT') throw err;
      });
      await unlink(metaPath).catch((err) => {
        if (err?.code !== 'ENOENT') throw err;
      });
      report.cleaned.push(stagedFilename);
    }
  }

  for (const entry of entries) {
    if (!claimedFiles.has(entry)) {
      report.skipped.push({ file: entry, reason: 'Archivo sin manifiesto de recuperación; se conserva.' });
    }
  }

  if (report.skipped.length) {
    console.warn('Recuperación documental: hay archivos ambiguos conservados en .delete-staging:', report.skipped);
  }

  await rmdir(stagingDir).catch(() => {});
  return report;
}

export async function deleteDocumentSafely(store, id, hooks = {}) {
  return store.enqueue(async () => {
    const originalRaw = await readFile(store.dataFile, 'utf8');
    const workspace = normalizeWorkspace(JSON.parse(originalRaw));
    const document = requireRecord(workspace.documents, id, 'Documento');
    const filePath = await findLocalDocumentFile(store.documentDir, document);

    let stagedPath = null;
    let metaPath = null;
    const stagingDir = resolve(dirname(store.documentDir), '.delete-staging');

    if (filePath) {
      await mkdir(stagingDir, { recursive: true });
      const opName = `${document.id}-${randomUUID()}`;
      const stagedFilename = `${opName}.bin`;
      stagedPath = join(stagingDir, stagedFilename);
      metaPath = join(stagingDir, `${opName}.meta.json`);
      await atomicWrite(metaPath, `${JSON.stringify({
        documentId: document.id,
        originalFilename: basename(filePath),
        stagedFilename
      }, null, 2)}\n`);
      try {
        await rename(filePath, stagedPath);
      } catch (error) {
        await unlink(metaPath).catch(() => {});
        await rmdir(stagingDir).catch(() => {});
        if (error?.code === 'ENOENT') {
          stagedPath = null;
          metaPath = null;
        } else {
          const failure = new Error(`No se pudo preparar la eliminación del archivo físico: ${error.message}`);
          failure.statusCode = 500;
          throw failure;
        }
      }
    }

    workspace.documents = workspace.documents.filter((entry) => entry.id !== id);

    try {
      if (hooks.beforeSave) await hooks.beforeSave(workspace);
      await store.saveUnlocked(workspace);
    } catch (saveError) {
      const rollbackErrors = [];
      if (stagedPath && filePath) {
        try {
          await rename(stagedPath, filePath);
        } catch (rollbackError) {
          rollbackErrors.push(rollbackError.message);
        }
      }
      if (metaPath && !rollbackErrors.length) {
        await unlink(metaPath).catch(() => {});
      }
      await rmdir(stagingDir).catch(() => {});
      const failure = new Error(
        rollbackErrors.length
          ? `Error al guardar el workspace (${saveError.message}) y al restaurar el archivo (${rollbackErrors.join('; ')}).`
          : `No se pudo guardar el workspace al eliminar el documento: ${saveError.message}`
      );
      failure.statusCode = Number(saveError?.statusCode) || 500;
      throw failure;
    }

    if (stagedPath) {
      try {
        if (hooks.unlinkFile) await hooks.unlinkFile(stagedPath);
        else await unlink(stagedPath);
      } catch (unlinkError) {
        if (unlinkError?.code !== 'ENOENT') {
          const rollbackErrors = [];
          try {
            await rename(stagedPath, filePath);
          } catch (rollbackError) {
            rollbackErrors.push(`archivo: ${rollbackError.message}`);
          }
          try {
            await atomicWrite(store.dataFile, originalRaw.endsWith('\n') ? originalRaw : `${originalRaw}\n`);
          } catch (rollbackError) {
            rollbackErrors.push(`workspace: ${rollbackError.message}`);
          }
          if (metaPath && !rollbackErrors.length) {
            await unlink(metaPath).catch(() => {});
          }
          await rmdir(stagingDir).catch(() => {});
          const failure = new Error(
            rollbackErrors.length
              ? `No se pudo eliminar el archivo físico (${unlinkError.message}) y la reversión fue parcial (${rollbackErrors.join('; ')}).`
              : `No se pudo eliminar el archivo físico del documento: ${unlinkError.message}`
          );
          failure.statusCode = 500;
          throw failure;
        }
      }
    }

    if (metaPath) await unlink(metaPath).catch(() => {});
    await rmdir(stagingDir).catch(() => {});
    return { document };
  });
}

function requireChoice(value, choices, fieldName) {
  if (!choices.includes(value)) {
    const error = new Error(`${fieldName} no es válido.`);
    error.statusCode = 400;
    throw error;
  }
  return value;
}

export function clientValuesFromBody(body, options = {}) {
  const isNew = Boolean(options.isNew);
  const name = cleanText(body.name);
  const type = cleanText(body.type);
  if (!name) {
    const error = new Error('El nombre del cliente es obligatorio.');
    error.statusCode = 400;
    throw error;
  }
  const typeWasSent = options.typeWasSent ?? Object.hasOwn(body, 'type');
  if (isNew || typeWasSent) requireChoice(type, BUSINESS_TYPES, 'El tipo de negocio');

  const values = {
    name,
    type,
    taxId: cleanText(body.taxId),
    address: cleanText(body.address),
    postalCode: cleanText(body.postalCode),
    contact: cleanText(body.contact),
    email: cleanText(body.email),
    phone: cleanText(body.phone),
    status: requireChoice(cleanText(body.status, 'Seguimiento'), CLIENT_STATUSES, 'El estado del cliente'),
    nextAction: cleanText(body.nextAction),
    nextActionDate: normalizeDate(body.nextActionDate)
  };

  const localityWasSent = options.localityWasSent ?? ['localityId', 'localityName', 'provinceCode', 'province'].some((key) => Object.hasOwn(body, key));
  if (isNew || localityWasSent) {
    const localityId = nullableText(body.localityId);
    const localityName = nullableText(body.localityName);
    const provinceCode = nullableText(body.provinceCode);
    const province = nullableText(body.province);
    const allEmpty = !localityId && !localityName && !provinceCode && !province;
    if (!allEmpty) {
      if (!/^\d{5}$/.test(localityId || '') || !localityName || !/^\d{2}$/.test(provinceCode || '') || !province) {
        const error = new Error('Selecciona una localidad válida de la relación oficial del INE.');
        error.statusCode = 400;
        throw error;
      }
      if (!localityId.startsWith(provinceCode)) {
        const error = new Error('El código de localidad no coincide con la provincia.');
        error.statusCode = 400;
        throw error;
      }
    }
    values.localityId = localityId;
    values.localityName = localityName;
    values.provinceCode = provinceCode;
    values.province = province;
    values.city = localityName || '';
  }
  return values;
}

export function normalizeBudgetLines(lines, workspace, projectId, options = {}) {
  if (!Array.isArray(lines) || !lines.length) {
    const error = new Error('Añade y completa al menos una línea de presupuesto.');
    error.statusCode = 400;
    throw error;
  }
  const existingLines = new Map((workspace.budgetLines || []).filter((line) => line.projectId === projectId).map((line) => [line.id, line]));
  const catalogIds = new Set();
  const ownerId = ownerIdFor(workspace);

  return lines.map((input, index) => {
    const requestedId = cleanText(input?.id);
    const existing = requestedId ? existingLines.get(requestedId) : null;
    const catalogItemId = nullableText(input?.catalogItemId);
    const catalogItem = catalogItemId ? catalogItemById(catalogItemId) : null;
    if (catalogItemId && !catalogItem && !existing && !options.allowUnknownCatalogItems) {
      const error = new Error(`El servicio de catálogo ${catalogItemId} no existe.`);
      error.statusCode = 400;
      throw error;
    }
    if (catalogItemId) {
      if (catalogIds.has(catalogItemId)) {
        const error = new Error('No se puede añadir dos veces el mismo servicio del catálogo.');
        error.statusCode = 400;
        throw error;
      }
      catalogIds.add(catalogItemId);
    }
    const name = cleanText(input?.name, catalogItem?.name || existing?.name || '');
    if (!name) {
      const error = new Error(`La línea ${index + 1} necesita un nombre.`);
      error.statusCode = 400;
      throw error;
    }
    const agreedPriceCents = Number(input?.agreedPriceCents);
    if (!Number.isFinite(agreedPriceCents) || agreedPriceCents < 0) {
      const error = new Error(`La línea “${name}” necesita un precio acordado válido.`);
      error.statusCode = 400;
      throw error;
    }
    const requiresPositiveCustomPrice = (!catalogItemId || catalogItem?.pricingMode === 'quote')
      && cleanText(input?.lineType, existing?.lineType || 'otro') !== 'legado';
    if (requiresPositiveCustomPrice && agreedPriceCents <= 0) {
      const error = new Error(`La línea “${name}” necesita un precio personalizado mayor que cero.`);
      error.statusCode = 400;
      throw error;
    }
    const rawBase = input?.basePriceCents ?? existing?.basePriceCents ?? catalogItem?.basePriceCents ?? null;
    const basePriceCents = rawBase === null || rawBase === undefined || rawBase === ''
      ? null
      : Math.max(0, Math.round(Number(rawBase) || 0));
    return {
      id: existing?.id || (requestedId.startsWith('lin_') ? requestedId : makeId('lin')),
      ownerId,
      projectId,
      catalogItemId,
      lineType: cleanText(input?.lineType, catalogItem?.type || existing?.lineType || 'otro'),
      name,
      description: cleanText(input?.description, catalogItem?.description || existing?.description || ''),
      basePriceCents,
      agreedPriceCents: Math.round(agreedPriceCents),
      billingPeriod: nullableText(input?.billingPeriod ?? catalogItem?.billingPeriod ?? existing?.billingPeriod),
      sortOrder: index,
      createdAt: existing?.createdAt || nowIso()
    };
  });
}

export function projectValuesFromBody(body, workspace, projectId, options = {}) {
  const name = cleanText(body.name);
  const clientId = cleanText(body.clientId);
  if (!name || !clientId) {
    const error = new Error('Cliente y nombre del proyecto son obligatorios.');
    error.statusCode = 400;
    throw error;
  }
  requireRecord(workspace.clients, clientId, 'Cliente');
  const lines = normalizeBudgetLines(body.budgetLines, workspace, projectId, options);
  return {
    values: {
      clientId,
      name,
      service: lines.map((line) => line.name).join(', '),
      status: requireChoice(cleanText(body.status, 'Planificado'), PROJECT_STATUSES, 'El estado del proyecto'),
      progress: Math.min(100, Math.max(0, Math.round(Number(body.progress) || 0))),
      dueDate: normalizeDate(body.dueDate),
      budgetCents: lines.reduce((sum, line) => sum + line.agreedPriceCents, 0)
    },
    lines
  };
}

export function taskValuesFromBody(body, workspace) {
  const title = cleanText(body.title);
  if (!title) {
    const error = new Error('El título de la tarea es obligatorio.');
    error.statusCode = 400;
    throw error;
  }
  const clientId = nullableText(body.clientId);
  const projectId = nullableText(body.projectId);
  assertClientProjectRelation(workspace, clientId, projectId);
  return {
    clientId,
    projectId,
    title,
    dueDate: normalizeDate(body.dueDate),
    priority: requireChoice(cleanText(body.priority, 'Media'), TASK_PRIORITIES, 'La prioridad'),
    status: requireChoice(cleanText(body.status, 'Activa'), TASK_STATUSES, 'El estado de la tarea')
  };
}

export function createAutomaticTask(workspace, client, previous = null) {
  const nextAction = cleanText(client.nextAction);
  const nextActionDate = nullableText(client.nextActionDate);
  if (!nextAction) return null;
  if (previous && cleanText(previous.nextAction) === nextAction && nullableText(previous.nextActionDate) === nextActionDate) return null;
  const task = {
    id: makeId('tar'),
    ownerId: ownerIdFor(workspace),
    clientId: client.id,
    projectId: null,
    title: nextAction,
    dueDate: nextActionDate,
    priority: 'Media',
    status: 'Activa',
    createdAt: nowIso()
  };
  workspace.tasks.push(task);
  return task;
}

async function exists(path) {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function atomicWrite(filePath, content) {
  await mkdir(dirname(filePath), { recursive: true });
  const temporary = `${filePath}.tmp`;
  await writeFile(temporary, content, 'utf8');
  await rename(temporary, filePath);
}

export class WorkspaceStore {
  constructor(options) {
    this.dataFile = resolve(options.dataFile);
    this.backupDir = resolve(options.backupDir);
    this.documentDir = resolve(options.documentDir);
    this.queue = Promise.resolve();
  }

  enqueue(operation) {
    const run = this.queue.then(operation, operation);
    this.queue = run.catch(() => {});
    return run;
  }

  async initialize() {
    await mkdir(dirname(this.dataFile), { recursive: true });
    await mkdir(this.backupDir, { recursive: true });
    await mkdir(this.documentDir, { recursive: true });
    if (!(await exists(this.dataFile))) {
      await atomicWrite(this.dataFile, `${JSON.stringify(emptyWorkspace(), null, 2)}\n`);
    }
    await recoverStagedDocumentDeletions(this);
    await this.load();
  }

  async load() {
    const raw = await readFile(this.dataFile, 'utf8');
    return normalizeWorkspace(JSON.parse(raw));
  }

  async backupUnlocked() {
    await mkdir(this.backupDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    await copyFile(this.dataFile, join(this.backupDir, `workspace-${stamp}-${randomUUID().slice(0, 8)}.json`));
    const backups = (await readdir(this.backupDir))
      .filter((name) => /^workspace-.*\.json$/.test(name))
      .sort()
      .reverse();
    await Promise.all(backups.slice(50).map((name) => unlink(join(this.backupDir, name))));
  }

  async saveUnlocked(workspace, options = {}) {
    const normalized = normalizeWorkspace(workspace);
    if (options.backup !== false) await this.backupUnlocked();
    await atomicWrite(this.dataFile, `${JSON.stringify(normalized, null, 2)}\n`);
    return normalized;
  }

  async mutate(mutator) {
    return this.enqueue(async () => {
      const workspace = await this.load();
      const result = await mutator(workspace);
      await this.saveUnlocked(workspace);
      return result;
    });
  }

  async reset(confirmation) {
    if (confirmation !== RESET_CONFIRMATION) {
      const error = new Error(`Escribe exactamente ${RESET_CONFIRMATION} para confirmar.`);
      error.statusCode = 400;
      throw error;
    }
    return this.enqueue(async () => {
      const originalRaw = await readFile(this.dataFile, 'utf8');
      const original = normalizeWorkspace(JSON.parse(originalRaw));
      const resetId = randomUUID();
      const stageDir = resolve(dirname(this.dataFile), `reset-staging-${resetId}`);
      const stagedDocuments = join(stageDir, 'documents');
      const stagedBackups = join(stageDir, 'backups');
      let documentsMoved = false;
      let backupsMoved = false;
      let workspaceWritten = false;

      await mkdir(stageDir, { recursive: true });
      try {
        if (await exists(this.documentDir)) {
          await rename(this.documentDir, stagedDocuments);
          documentsMoved = true;
        }
        if (await exists(this.backupDir)) {
          await rename(this.backupDir, stagedBackups);
          backupsMoved = true;
        }
        await mkdir(this.documentDir, { recursive: true });
        await mkdir(this.backupDir, { recursive: true });
        const clean = emptyWorkspace(original.user);
        await this.saveUnlocked(clean, { backup: false });
        workspaceWritten = true;
        await rm(stageDir, { recursive: true, force: true });
        return clean;
      } catch (error) {
        const rollbackErrors = [];
        try {
          if (workspaceWritten) await atomicWrite(this.dataFile, originalRaw.endsWith('\n') ? originalRaw : `${originalRaw}\n`);
        } catch (rollbackError) {
          rollbackErrors.push(`workspace: ${rollbackError.message}`);
        }
        try {
          await rm(this.documentDir, { recursive: true, force: true });
          if (documentsMoved && await exists(stagedDocuments)) await rename(stagedDocuments, this.documentDir);
          else await mkdir(this.documentDir, { recursive: true });
        } catch (rollbackError) {
          rollbackErrors.push(`documentos: ${rollbackError.message}`);
        }
        try {
          await rm(this.backupDir, { recursive: true, force: true });
          if (backupsMoved && await exists(stagedBackups)) await rename(stagedBackups, this.backupDir);
          else await mkdir(this.backupDir, { recursive: true });
        } catch (rollbackError) {
          rollbackErrors.push(`copias: ${rollbackError.message}`);
        }
        await rm(stageDir, { recursive: true, force: true }).catch(() => {});
        const failure = new Error(rollbackErrors.length
          ? `El restablecimiento falló y la reversión fue parcial: ${rollbackErrors.join('; ')}`
          : `No se pudo completar el restablecimiento: ${error.message}`);
        failure.statusCode = 500;
        failure.partial = rollbackErrors.length > 0;
        failure.details = rollbackErrors;
        throw failure;
      }
    });
  }
}
