import http from 'node:http';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, readdir, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SERVICE_CATALOG, CATALOG_CATEGORIES, CATALOG_VERSION } from './src/shared/catalog.js';
import {
  WorkspaceStore,
  assertClientProjectRelation,
  assertProjectClientChangeAllowed,
  assertQuoteVersionEditable,
  calculateQuoteVersionTotals,
  clientValuesFromBody,
  createAutomaticTask,
  createQuoteRevision,
  createQuoteWithDraftVersion,
  deleteDocumentSafely,
  findLocalDocumentFile,
  formatContentDisposition,
  freezeQuoteVersion,
  makeId,
  nextQuoteNumber,
  normalizeQuoteLine,
  normalizeBudgetLines,
  normalizeDate,
  nullableText,
  nowIso,
  ownerIdFor,
  parseMoneyToCents,
  projectValuesFromBody,
  requireRecord,
  safeDocumentFilename,
  taskValuesFromBody,
  transitionQuote,
  updateDraftQuoteVersion,
  validateIssuerLogoFile,
  validateUploadedDocumentFile
} from './src/server/workspace.js';
import { MunicipalityDirectory } from './src/server/municipalities.js';
import { cleanText } from './src/shared/text.js';
import { defaultBusinessProfile } from './src/shared/quotes.js';
import { createIssuedIssuerSnapshot, normalizeIssuedIssuerSnapshot, normalizeIssuerProfile, validateIssuerProfileInput } from './src/shared/issuer.js';
import { deriveDueAlerts } from './src/shared/alerts.js';
import { generateQuotePdfBuffer, safeQuotePdfFilename } from './src/server/quote-pdf.js';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const PUBLIC_DIR = resolve(ROOT, 'public');
const DATA_FILE = resolve(process.env.DATA_FILE || join(ROOT, 'data', 'workspace.json'));
const BACKUP_DIR = resolve(process.env.BACKUP_DIR || join(ROOT, 'data', 'backups'));
const DOCUMENT_DIR = resolve(process.env.DOCUMENT_DIR || join(ROOT, 'storage', 'documents'));
const ISSUER_DIR = resolve(process.env.ISSUER_DIR || join(dirname(DOCUMENT_DIR), 'issuer'));
const ISSUER_HISTORY_DIR = resolve(ISSUER_DIR, 'history');
const MUNICIPALITIES_CACHE_FILE = resolve(process.env.MUNICIPALITIES_CACHE_FILE || join(ROOT, 'data', 'reference', 'municipalities-ine-2026.json'));
const PORT = Number(process.env.PORT || 4173);
const HOST = process.env.HOST || '127.0.0.1';
const MAX_JSON_BYTES = 2 * 1024 * 1024;
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const MAX_MULTIPART_BYTES = MAX_UPLOAD_BYTES + 1024 * 1024;

const store = new WorkspaceStore({ dataFile: DATA_FILE, backupDir: BACKUP_DIR, documentDir: DOCUMENT_DIR });
const municipalities = new MunicipalityDirectory({
  cacheFile: MUNICIPALITIES_CACHE_FILE,
  sourceUrl: process.env.MUNICIPALITIES_SOURCE_URL,
  allowSmallData: process.env.ALLOW_SMALL_MUNICIPALITY_DATA === '1'
});

const MIME_TYPES = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.webmanifest', 'application/manifest+json; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
  ['.pdf', 'application/pdf'],
  ['.ico', 'image/x-icon'],
  ['.txt', 'text/plain; charset=utf-8']
]);

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  res.end(body);
}

function sendError(res, statusCode, message, details = null) {
  sendJson(res, statusCode, { error: message, ...(details ? { details } : {}) });
}

async function readBody(req, limit = MAX_JSON_BYTES) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > limit) {
      const error = new Error('El contenido enviado es demasiado grande.');
      error.statusCode = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readJson(req) {
  const body = await readBody(req);
  if (!body.length) return {};
  try {
    return JSON.parse(body.toString('utf8'));
  } catch {
    const error = new Error('El JSON enviado no es válido.');
    error.statusCode = 400;
    throw error;
  }
}

async function readFormData(req, requestUrl) {
  const contentLength = Number(req.headers['content-length']);
  if (Number.isFinite(contentLength) && contentLength > MAX_MULTIPART_BYTES) {
    const error = new Error('El archivo supera el límite de 10 MB.');
    error.statusCode = 413;
    throw error;
  }

  let received = 0;
  let limitError = null;
  const limitedBody = new ReadableStream({
    start(controller) {
      req.on('data', (chunk) => {
        if (limitError) return;
        received += chunk.length;
        if (received > MAX_MULTIPART_BYTES) {
          limitError = new Error('El archivo supera el límite de 10 MB.');
          limitError.statusCode = 413;
          req.pause();
          controller.error(limitError);
          return;
        }
        controller.enqueue(chunk);
      });
      req.on('end', () => {
        if (!limitError) controller.close();
      });
      req.on('error', (error) => {
        if (!limitError) controller.error(error);
      });
    },
    cancel() {
      req.pause();
    }
  });

  const request = new Request(requestUrl, {
    method: req.method,
    headers: req.headers,
    body: limitedBody,
    duplex: 'half'
  });

  try {
    return await request.formData();
  } catch (error) {
    if (limitError) throw limitError;
    if (error?.statusCode) throw error;
    const parseError = new Error('La petición de subida no es válida o se interrumpió.');
    parseError.statusCode = 400;
    throw parseError;
  }
}

const BUSINESS_PROFILE_FIELDS = Object.freeze([
  'tradeName',
  'legalName',
  'taxId',
  'address',
  'postalCode',
  'localityId',
  'localityName',
  'province',
  'email',
  'phone',
  'iban'
]);

function resolveLogoPathInDir(dir, logo) {
  if (!logo?.filename) return null;
  const safeName = basename(cleanText(logo.filename));
  if (!safeName || safeName !== logo.filename) return null;
  const resolved = resolve(dir, safeName);
  const rootPrefix = dir.endsWith(sep) ? dir : `${dir}${sep}`;
  if (!resolved.startsWith(rootPrefix)) return null;
  return resolved;
}

function resolveIssuerLogoPath(logo) {
  return resolveLogoPathInDir(ISSUER_DIR, logo);
}

function resolveIssuerHistoryLogoPath(logo) {
  return resolveLogoPathInDir(ISSUER_HISTORY_DIR, logo);
}

async function persistHistoricalIssuerLogo(logo) {
  if (!logo) return null;
  const sourcePath = resolveIssuerLogoPath(logo);
  if (!sourcePath) {
    const error = new Error('La referencia del logotipo actual no es válida.');
    error.statusCode = 409;
    throw error;
  }
  let buffer;
  try {
    buffer = await readFile(sourcePath);
  } catch {
    const error = new Error('El archivo del logotipo actual no está disponible para emitir el presupuesto.');
    error.statusCode = 409;
    throw error;
  }
  const hash = createHash('sha256').update(buffer).digest('hex');
  const ext = extname(logo.filename).toLowerCase() || (logo.contentType === 'image/png' ? '.png' : logo.contentType === 'image/webp' ? '.webp' : '.jpg');
  const historyFilename = `${hash}${ext}`;
  const targetPath = resolve(ISSUER_HISTORY_DIR, historyFilename);
  await mkdir(ISSUER_HISTORY_DIR, { recursive: true });
  try {
    await stat(targetPath);
  } catch {
    await writeFile(targetPath, buffer);
  }
  return {
    filename: historyFilename,
    contentType: logo.contentType,
    size: buffer.length,
    updatedAt: logo.updatedAt || nowIso()
  };
}

async function handleIssuerSettings(req, res) {
  if (req.method === 'GET') {
    const workspace = await store.load();
    sendJson(res, 200, { issuerProfile: normalizeIssuerProfile(workspace.issuerProfile) });
    return true;
  }

  if (req.method !== 'PATCH') return false;

  const body = await readJson(req);
  const { values, errors } = validateIssuerProfileInput(body, { rejectUnknown: true });
  if (Object.keys(errors).length) {
    const firstMessage = errors._form || errors._unknown || Object.values(errors)[0] || 'Revisa los datos del perfil.';
    const error = new Error(firstMessage);
    error.statusCode = 400;
    error.details = { fields: errors };
    throw error;
  }

  const result = await store.mutate((workspace) => {
    const current = normalizeIssuerProfile(workspace.issuerProfile);
    workspace.issuerProfile = normalizeIssuerProfile({
      ...current,
      ...values,
      logo: current.logo,
      updatedAt: nowIso()
    });
    return { issuerProfile: workspace.issuerProfile };
  });

  sendJson(res, 200, result);
  return true;
}

async function handleIssuerLogo(req, res, requestUrl) {
  if (req.method === 'GET') {
    const workspace = await store.load();
    const logo = normalizeIssuerProfile(workspace.issuerProfile).logo;
    const filePath = resolveIssuerLogoPath(logo);
    if (!filePath) {
      sendError(res, 404, 'No hay logotipo corporativo configurado.');
      return true;
    }
    let info;
    try {
      info = await stat(filePath);
    } catch {
      sendError(res, 404, 'El archivo del logotipo no está disponible.');
      return true;
    }
    res.writeHead(200, {
      'Content-Type': logo.contentType,
      'Content-Length': info.size,
      'Cache-Control': 'private, no-store',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'X-Content-Type-Options': 'nosniff'
    });
    createReadStream(filePath).pipe(res);
    return true;
  }

  if (req.method === 'POST') {
    const form = await readFormData(req, requestUrl);
    const file = form.get('file');
    if (!file || typeof file === 'string' || typeof file.arrayBuffer !== 'function') {
      sendError(res, 400, 'Selecciona un archivo de imagen.');
      return true;
    }
    const fileBuffer = Buffer.from(await file.arrayBuffer());
    const validated = validateIssuerLogoFile(file, fileBuffer);
    const extension = validated.extension === '.jpeg' ? '.jpg' : validated.extension;
    const newFilename = `issuer-${makeId('logo')}${extension}`;
    const newFilePath = resolve(ISSUER_DIR, newFilename);

    await mkdir(ISSUER_DIR, { recursive: true });
    await writeFile(newFilePath, fileBuffer);

    let previousLogoPath = null;
    try {
      const result = await store.mutate((workspace) => {
        const current = normalizeIssuerProfile(workspace.issuerProfile);
        previousLogoPath = resolveIssuerLogoPath(current.logo);
        const timestamp = nowIso();
        workspace.issuerProfile = normalizeIssuerProfile({
          ...current,
          logo: {
            filename: newFilename,
            contentType: validated.mime,
            size: validated.size,
            updatedAt: timestamp
          },
          updatedAt: timestamp
        });
        return { issuerProfile: workspace.issuerProfile };
      });
      if (previousLogoPath && previousLogoPath !== newFilePath) {
        await unlink(previousLogoPath).catch(() => {});
      }
      sendJson(res, 200, result);
    } catch (error) {
      await unlink(newFilePath).catch(() => {});
      throw error;
    }
    return true;
  }

  if (req.method === 'DELETE') {
    let previousLogoPath = null;
    const result = await store.mutate((workspace) => {
      const current = normalizeIssuerProfile(workspace.issuerProfile);
      previousLogoPath = resolveIssuerLogoPath(current.logo);
      workspace.issuerProfile = normalizeIssuerProfile({
        ...current,
        logo: null,
        updatedAt: nowIso()
      });
      return { issuerProfile: workspace.issuerProfile };
    });
    if (previousLogoPath) {
      await unlink(previousLogoPath).catch(() => {});
    }
    sendJson(res, 200, result);
    return true;
  }

  return false;
}

async function handleBusinessProfile(req, res) {
  if (req.method === 'GET') {
    const workspace = await store.load();
    sendJson(res, 200, { businessProfile: workspace.businessProfile });
    return true;
  }

  if (req.method !== 'PATCH') return false;

  const body = await readJson(req);
  const result = await store.mutate((workspace) => {
    const updates = {};

    for (const key of BUSINESS_PROFILE_FIELDS) {
      if (Object.hasOwn(body, key)) updates[key] = body[key];
    }

    workspace.businessProfile = defaultBusinessProfile({
      ...workspace.businessProfile,
      ...updates
    });

    return { businessProfile: workspace.businessProfile };
  });

  sendJson(res, 200, result);
  return true;
}

function quoteApiView(workspace, quote) {
  const quoteVersion = workspace.quoteVersions.find(
    (version) => version.quoteId === quote.id && version.version === quote.currentVersion
  ) || null;

  const quoteLines = quoteVersion
    ? workspace.quoteLines
        .filter((line) => line.quoteVersionId === quoteVersion.id)
        .sort((left, right) => left.sortOrder - right.sortOrder)
    : [];

  return {
    quote,
    quoteVersion,
    quoteLines
  };
}

function quoteHistoryApiView(workspace, quote) {
  const versions = workspace.quoteVersions
    .filter((version) => version.quoteId === quote.id)
    .sort((left, right) => left.version - right.version)
    .map((quoteVersion) => {
      const quoteLines = workspace.quoteLines
        .filter((line) => line.quoteVersionId === quoteVersion.id)
        .sort((left, right) => left.sortOrder - right.sortOrder);
      return {
        quoteVersion,
        quoteLines
      };
    });

  return {
    quote,
    versions
  };
}

async function handleQuoteAction(req, res, pathname) {
  const match = pathname.match(/^\/api\/quotes\/([^/]+)\/(issue|send|accept|reject|revise)$/);
  if (!match) return false;
  if (req.method !== 'POST') return false;

  const quoteId = decodeURIComponent(match[1]);
  const action = match[2];
  const body = await readJson(req);

  // Fase 3C: al emitir una versión definitiva se congela una copia inmutable del perfil y logotipo vigentes.
  if (action === 'issue') {
    const precheckWorkspace = await store.load();
    const precheckQuote = requireRecord(precheckWorkspace.quotes, quoteId, 'Presupuesto');
    const precheckVersion = precheckWorkspace.quoteVersions.find(
      (version) => version.quoteId === precheckQuote.id && version.version === precheckQuote.currentVersion
    );
    if (!precheckVersion) {
      const error = new Error('No se encontró la versión actual del presupuesto.');
      error.statusCode = 409;
      throw error;
    }
    assertQuoteVersionEditable(precheckVersion);
    const currentIssuer = normalizeIssuerProfile(precheckWorkspace.issuerProfile);
    const historicalLogo = currentIssuer.logo
      ? await persistHistoricalIssuerLogo(currentIssuer.logo)
      : null;

    const result = await store.mutate((workspace) => {
      const quote = requireRecord(workspace.quotes, quoteId, 'Presupuesto');
      const quoteVersion = workspace.quoteVersions.find(
        (version) => version.quoteId === quote.id && version.version === quote.currentVersion
      );
      if (!quoteVersion) {
        const error = new Error('No se encontró la versión actual del presupuesto.');
        error.statusCode = 409;
        throw error;
      }
      assertQuoteVersionEditable(quoteVersion);

      const client = requireRecord(workspace.clients, quote.clientId, 'Cliente');

      const refreshedVersion = updateDraftQuoteVersion(
        quoteVersion,
        {},
        {
          client,
          businessProfile: workspace.businessProfile,
          user: workspace.user
        }
      );

      const issuedVersion = freezeQuoteVersion(refreshedVersion, {
        issueDate: body.issueDate,
        validUntil: Object.hasOwn(body, 'validUntil')
          ? body.validUntil
          : refreshedVersion.validUntil
      });
      const hasConfiguredIssuer = Boolean(
        currentIssuer.personalName || currentIssuer.companyName || currentIssuer.legalName
        || currentIssuer.taxId || currentIssuer.address || currentIssuer.postalCode
        || currentIssuer.localityName || currentIssuer.province || currentIssuer.country
        || currentIssuer.email || currentIssuer.phone || currentIssuer.website
        || historicalLogo
      );
      if (hasConfiguredIssuer) {
        issuedVersion.issuerSnapshot = createIssuedIssuerSnapshot(
          currentIssuer,
          historicalLogo,
          issuedVersion.emittedAt
        );
      }

      Object.assign(quoteVersion, issuedVersion);

      quote.status = 'issued';
      quote.updatedAt = issuedVersion.updatedAt;

      return quoteApiView(workspace, quote);
    });

    sendJson(res, 200, result);
    return true;
  }

  const result = await store.mutate((workspace) => {
    const quote = requireRecord(workspace.quotes, quoteId, 'Presupuesto');

    const quoteVersion = workspace.quoteVersions.find(
      (version) => version.quoteId === quote.id && version.version === quote.currentVersion
    );

    if (!quoteVersion) {
      const error = new Error('No se encontró la versión actual del presupuesto.');
      error.statusCode = 409;
      throw error;
    }

    if (action === 'revise') {
      const client = requireRecord(workspace.clients, quote.clientId, 'Cliente');
      const previousLines = workspace.quoteLines.filter(
        (line) => line.quoteVersionId === quoteVersion.id
      );

      const { quote: updatedQuote, quoteVersion: newVersion, quoteLines: newLines } = createQuoteRevision({
        quote,
        currentVersionRecord: quoteVersion,
        lines: previousLines,
        client,
        businessProfile: workspace.businessProfile,
        user: workspace.user
      });

      Object.assign(quote, updatedQuote);
      workspace.quoteVersions.push(newVersion);
      workspace.quoteLines.push(...newLines);

      return quoteApiView(workspace, quote);
    }

    if (action === 'issue') {
      assertQuoteVersionEditable(quoteVersion);

      const client = requireRecord(workspace.clients, quote.clientId, 'Cliente');

      // Los snapshots se actualizan por última vez en el momento de emisión.
      const refreshedVersion = updateDraftQuoteVersion(
        quoteVersion,
        {},
        {
          client,
          businessProfile: workspace.businessProfile,
          user: workspace.user
        }
      );

      const issuedVersion = freezeQuoteVersion(refreshedVersion, {
        issueDate: body.issueDate,
        validUntil: Object.hasOwn(body, 'validUntil')
          ? body.validUntil
          : refreshedVersion.validUntil
      });

      Object.assign(quoteVersion, issuedVersion);

      quote.status = 'issued';
      quote.updatedAt = issuedVersion.updatedAt;

      return quoteApiView(workspace, quote);
    }

    const targetStatus = action === 'send'
      ? 'sent'
      : (action === 'accept' ? 'accepted' : 'rejected');

    const { quote: updatedQuote, quoteVersion: updatedVersion } = transitionQuote(
      quote,
      quoteVersion,
      targetStatus
    );

    Object.assign(quoteVersion, updatedVersion);
    Object.assign(quote, updatedQuote);

    return quoteApiView(workspace, quote);
  });

  sendJson(res, 200, result);
  return true;
}

async function handleQuoteProjectCreate(req, res, pathname) {
  const match = pathname.match(/^\/api\/quotes\/([^/]+)\/project$/);
  if (!match) return false;
  if (req.method !== 'POST') return false;

  const quoteId = decodeURIComponent(match[1]);
  const body = await readJson(req);

  const result = await store.mutate((workspace) => {
    const quote = requireRecord(workspace.quotes, quoteId, 'Presupuesto');

    if (quote.status !== 'accepted' || !quote.acceptedVersion) {
      const error = new Error(
        'Solo puede crearse un proyecto desde un presupuesto aceptado.'
      );
      error.statusCode = 409;
      throw error;
    }

    if (quote.projectId) {
      const error = new Error(
        'Este presupuesto ya está vinculado a un proyecto.'
      );
      error.statusCode = 409;
      throw error;
    }

    const acceptedVersion = workspace.quoteVersions.find(
      (version) =>
        version.quoteId === quote.id &&
        Number(version.version) === Number(quote.acceptedVersion)
    );

    if (!acceptedVersion || acceptedVersion.status !== 'accepted') {
      const error = new Error(
        'No se encontró la versión aceptada del presupuesto.'
      );
      error.statusCode = 409;
      throw error;
    }

    const acceptedQuoteLines = workspace.quoteLines
      .filter((line) => line.quoteVersionId === acceptedVersion.id)
      .sort(
        (left, right) =>
          Number(left.sortOrder || 0) - Number(right.sortOrder || 0)
      );

    if (!acceptedQuoteLines.length) {
      const error = new Error(
        'La versión aceptada no contiene líneas de presupuesto.'
      );
      error.statusCode = 409;
      throw error;
    }

    requireRecord(workspace.clients, quote.clientId, 'Cliente');

    const sourceBudgetLines = acceptedQuoteLines.map((line) => {
      const quantity = Math.max(1, Number(line.quantity) || 1);

      const agreedPriceCents =
        line.lineTotalCents === null ||
        line.lineTotalCents === undefined ||
        line.lineTotalCents === ''
          ? Math.round(
              quantity * (Number(line.agreedUnitPriceCents) || 0)
            )
          : Math.max(
              0,
              Math.round(Number(line.lineTotalCents) || 0)
            );

      const basePriceCents =
        line.baseUnitPriceCents === null ||
        line.baseUnitPriceCents === undefined ||
        line.baseUnitPriceCents === ''
          ? null
          : Math.max(
              0,
              Math.round(
                quantity * (Number(line.baseUnitPriceCents) || 0)
              )
            );

      const quantityNote =
        quantity !== 1
          ? `Cantidad aceptada: ${quantity}`
          : '';

      return {
        id: null,
        catalogItemId: line.catalogItemId || null,
        lineType: line.lineType,
        name: line.name,
        description: [
          cleanText(line.description),
          quantityNote
        ].filter(Boolean).join(' · '),
        basePriceCents,
        agreedPriceCents,
        billingPeriod: line.billingPeriod || null
      };
    });

    const projectId = makeId('pro');

    const { values, lines } = projectValuesFromBody(
      {
        clientId: quote.clientId,
        name: cleanText(body.name, `Proyecto ${quote.number}`),
        status: cleanText(body.status, 'Planificado'),
        progress: 0,
        dueDate: body.dueDate,
        budgetLines: sourceBudgetLines
      },
      workspace,
      projectId,
      { allowUnknownCatalogItems: true }
    );

    const timestamp = nowIso();

    const project = {
      id: projectId,
      ownerId: ownerIdFor(workspace),
      ...values,
      createdAt: timestamp
    };

    workspace.projects.push(project);
    workspace.budgetLines.push(...lines);

    quote.projectId = project.id;
    quote.updatedAt = timestamp;

    return {
      quote,
      project,
      budgetLines: lines,
      sourceQuoteVersion: Number(acceptedVersion.version)
    };
  });

  sendJson(res, 201, result);
  return true;
}

async function handleQuoteDraftDelete(req, res, pathname) {
  const match = pathname.match(/^\/api\/quotes\/([^/]+)\/draft$/);
  if (!match) return false;
  if (req.method !== 'DELETE') return false;

  const quoteId = decodeURIComponent(match[1]);

  const result = await store.mutate((workspace) => {
    const quote = requireRecord(workspace.quotes, quoteId, 'Presupuesto');

    const currentVersion = workspace.quoteVersions.find(
      (version) =>
        version.quoteId === quote.id &&
        Number(version.version) === Number(quote.currentVersion)
    );

    if (!currentVersion) {
      const error = new Error('No se encontró la versión actual del presupuesto.');
      error.statusCode = 409;
      throw error;
    }

    if (currentVersion.status !== 'draft') {
      const error = new Error('Solo puede eliminarse la versión actual cuando está en borrador.');
      error.statusCode = 409;
      throw error;
    }

    const currentVersionNumber = Math.max(
      1,
      Math.round(Number(currentVersion.version) || 1)
    );

    let previousVersion = null;

    if (currentVersionNumber > 1) {
      previousVersion = workspace.quoteVersions
        .filter(
          (version) =>
            version.quoteId === quote.id &&
            Number(version.version) < currentVersionNumber
        )
        .sort(
          (left, right) =>
            Number(right.version || 0) - Number(left.version || 0)
        )[0] || null;

      if (!previousVersion) {
        const error = new Error(
          'No se encontró la versión histórica anterior del presupuesto.'
        );
        error.statusCode = 409;
        throw error;
      }
    }

    // El borrado solo afecta a las líneas de la versión borrador actual.
    workspace.quoteLines = workspace.quoteLines.filter(
      (line) => line.quoteVersionId !== currentVersion.id
    );

    workspace.quoteVersions = workspace.quoteVersions.filter(
      (version) => version.id !== currentVersion.id
    );

    // Si era v1, desaparece el presupuesto completo.
    // La secuencia PRE no se decrementa ni se reutiliza.
    if (currentVersionNumber === 1) {
      workspace.quotes = workspace.quotes.filter(
        (entry) => entry.id !== quote.id
      );

      return {
        deletedQuote: true,
        quoteId: quote.id,
        deletedVersion: currentVersionNumber
      };
    }

    // Si era v2/v3..., recuperamos como actual la versión histórica anterior.
    quote.currentVersion = Number(previousVersion.version);
    quote.status = previousVersion.status;
    quote.updatedAt = new Date().toISOString();

    return {
      deletedQuote: false,
      quote,
      quoteVersion: previousVersion,
      deletedVersion: currentVersionNumber
    };
  });

  sendJson(res, 200, result);
  return true;
}

async function handleQuotePdf(req, res, pathname, searchParams) {
  const match = pathname.match(/^\/api\/quotes\/([^/]+)\/pdf$/);
  if (!match) return false;
  if (req.method !== 'GET') return false;

  const quoteId = decodeURIComponent(match[1]);
  const workspace = await store.load();
  const quote = requireRecord(workspace.quotes, quoteId, 'Presupuesto');

  const rawVersion = searchParams?.get('version');
  let targetVersionNumber = Number(quote.currentVersion) || 1;
  if (rawVersion !== null && rawVersion !== undefined && rawVersion !== '') {
    const parsedVersion = Number(rawVersion);
    if (!Number.isInteger(parsedVersion) || parsedVersion < 1) {
      const error = new Error('El número de versión indicado no es válido.');
      error.statusCode = 400;
      throw error;
    }
    targetVersionNumber = parsedVersion;
  }

  const quoteVersion = workspace.quoteVersions.find(
    (version) => version.quoteId === quote.id && Number(version.version) === targetVersionNumber
  );
  if (!quoteVersion) {
    const error = new Error(`No se encontró la versión v${targetVersionNumber} del presupuesto.`);
    error.statusCode = 404;
    throw error;
  }

  const quoteLines = workspace.quoteLines
    .filter((line) => line.quoteVersionId === quoteVersion.id)
    .sort((left, right) => (Number(left.sortOrder) || 0) - (Number(right.sortOrder) || 0));

  const project = quote.projectId
    ? workspace.projects.find((entry) => entry.id === quote.projectId) || null
    : null;
  const client = quote.clientId
    ? workspace.clients.find((entry) => entry.id === quote.clientId) || null
    : null;

  let pdfIssuerProfile = null;
  if (quoteVersion.status === 'draft') {
    const currentIssuer = normalizeIssuerProfile(workspace.issuerProfile);
    let draftLogoBuffer = null;
    if (currentIssuer.logo) {
      const currentLogoPath = resolveIssuerLogoPath(currentIssuer.logo);
      if (currentLogoPath) {
        draftLogoBuffer = await readFile(currentLogoPath).catch(() => null);
      }
    }
    pdfIssuerProfile = {
      ...currentIssuer,
      logoBuffer: draftLogoBuffer
    };
  } else {
    const v2Snapshot = normalizeIssuedIssuerSnapshot(quoteVersion.issuerSnapshot);
    if (v2Snapshot) {
      let historicalLogoBuffer = null;
      if (v2Snapshot.logo) {
        const historyPath = resolveIssuerHistoryLogoPath(v2Snapshot.logo);
        if (!historyPath) {
          const error = new Error('La referencia del logotipo histórico no es válida.');
          error.statusCode = 409;
          throw error;
        }
        try {
          historicalLogoBuffer = await readFile(historyPath);
        } catch {
          const error = new Error('El logotipo histórico de esta versión del presupuesto no está disponible.');
          error.statusCode = 409;
          throw error;
        }
      }
      pdfIssuerProfile = {
        ...v2Snapshot,
        logoBuffer: historicalLogoBuffer
      };
    }
  }

  const pdfBuffer = await generateQuotePdfBuffer({
    quote,
    quoteVersion,
    quoteLines,
    project,
    client,
    issuerProfile: pdfIssuerProfile
  });

  const filename = safeQuotePdfFilename(quote.number);
  res.writeHead(200, {
    'Content-Type': 'application/pdf',
    'Content-Disposition': formatContentDisposition(filename, true),
    'Content-Length': pdfBuffer.length,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store'
  });
  res.end(pdfBuffer);
  return true;
}

async function handleQuoteDetail(req, res, pathname) {
  const match = pathname.match(/^\/api\/quotes\/([^/]+)$/);
  if (!match) return false;
  if (req.method !== 'GET') return false;

  const quoteId = decodeURIComponent(match[1]);
  const workspace = await store.load();
  const quote = requireRecord(workspace.quotes, quoteId, 'Presupuesto');

  sendJson(res, 200, quoteHistoryApiView(workspace, quote));
  return true;
}

async function handleQuotes(req, res) {
  if (req.method === 'GET') {
    const workspace = await store.load();
    const quotes = [...workspace.quotes]
      .sort((left, right) => String(right.createdAt).localeCompare(String(left.createdAt)))
      .map((quote) => quoteApiView(workspace, quote));

    sendJson(res, 200, { quotes });
    return true;
  }

  if (req.method === 'PATCH') {
    const body = await readJson(req);
    const id = cleanText(body.id);

    if (!id) {
      const error = new Error('Indica el presupuesto que quieres modificar.');
      error.statusCode = 400;
      throw error;
    }

    if (body.lines !== undefined && !Array.isArray(body.lines)) {
      const error = new Error('Las líneas del presupuesto deben enviarse como una lista.');
      error.statusCode = 400;
      throw error;
    }

    const result = await store.mutate((workspace) => {
      const quote = requireRecord(workspace.quotes, id, 'Presupuesto');
      const quoteVersion = workspace.quoteVersions.find(
        (version) => version.quoteId === quote.id && version.version === quote.currentVersion
      );

      if (!quoteVersion) {
        const error = new Error('No se encontró la versión actual del presupuesto.');
        error.statusCode = 409;
        throw error;
      }

      assertQuoteVersionEditable(quoteVersion);

      const clientId = Object.hasOwn(body, 'clientId')
        ? cleanText(body.clientId)
        : quote.clientId;

      if (!clientId) {
        const error = new Error('Selecciona un cliente para el presupuesto.');
        error.statusCode = 400;
        throw error;
      }

      const client = requireRecord(workspace.clients, clientId, 'Cliente');

      let quoteLines = workspace.quoteLines
        .filter((line) => line.quoteVersionId === quoteVersion.id)
        .sort((left, right) => left.sortOrder - right.sortOrder);

      if (Array.isArray(body.lines)) {
        quoteLines = body.lines.map((line, index) => normalizeQuoteLine({
          ...line,
          sortOrder: index
        }, quoteVersion.id));

        workspace.quoteLines = workspace.quoteLines.filter(
          (line) => line.quoteVersionId !== quoteVersion.id
        );
        workspace.quoteLines.push(...quoteLines);
      }

      const vatEnabled = Object.hasOwn(body, 'vatEnabled')
        ? Boolean(body.vatEnabled)
        : quoteVersion.vatEnabled;

      const vatRate = Object.hasOwn(body, 'vatRate') && Number.isFinite(Number(body.vatRate))
        ? Number(body.vatRate)
        : quoteVersion.vatRate;

      const withholdingEnabled = Object.hasOwn(body, 'withholdingEnabled')
        ? Boolean(body.withholdingEnabled)
        : quoteVersion.withholdingEnabled;

      const withholdingRate = Object.hasOwn(body, 'withholdingRate') && Number.isFinite(Number(body.withholdingRate))
        ? Number(body.withholdingRate)
        : quoteVersion.withholdingRate;

      const totals = calculateQuoteVersionTotals(quoteLines, {
        vatEnabled,
        vatRate,
        withholdingEnabled,
        withholdingRate
      });

      const updates = {
        vatEnabled,
        vatRate,
        withholdingEnabled,
        withholdingRate,
        ...totals
      };

      if (Object.hasOwn(body, 'issueDate')) updates.issueDate = nullableText(body.issueDate);
      if (Object.hasOwn(body, 'validUntil')) updates.validUntil = nullableText(body.validUntil);
      if (Object.hasOwn(body, 'notes')) updates.notes = cleanText(body.notes);
      if (Object.hasOwn(body, 'paymentTerms')) updates.paymentTerms = cleanText(body.paymentTerms);
      if (Object.hasOwn(body, 'paymentMethod')) updates.paymentMethod = cleanText(body.paymentMethod);

      const updatedVersion = updateDraftQuoteVersion(
        quoteVersion,
        updates,
        {
          client,
          businessProfile: workspace.businessProfile,
          user: workspace.user
        }
      );

      Object.assign(quoteVersion, updatedVersion);

      quote.clientId = client.id;
      quote.status = quoteVersion.status;
      quote.updatedAt = quoteVersion.updatedAt;

      return quoteApiView(workspace, quote);
    });

    sendJson(res, 200, result);
    return true;
  }

  if (req.method !== 'POST') return false;

  const body = await readJson(req);
  const clientId = cleanText(body.clientId);

  if (!clientId) {
    const error = new Error('Selecciona un cliente para el presupuesto.');
    error.statusCode = 400;
    throw error;
  }

  if (body.lines !== undefined && !Array.isArray(body.lines)) {
    const error = new Error('Las líneas del presupuesto deben enviarse como una lista.');
    error.statusCode = 400;
    throw error;
  }

  const result = await store.mutate((workspace) => {
    const client = requireRecord(workspace.clients, clientId, 'Cliente');
    const number = nextQuoteNumber(workspace);

    const created = createQuoteWithDraftVersion({
      clientId,
      number,
      businessProfile: workspace.businessProfile,
      client,
      user: workspace.user,
      lines: Array.isArray(body.lines) ? body.lines : [],
      vatEnabled: body.vatEnabled,
      vatRate: body.vatRate,
      withholdingEnabled: body.withholdingEnabled,
      withholdingRate: body.withholdingRate,
      issueDate: body.issueDate,
      validUntil: body.validUntil,
      notes: body.notes,
      paymentTerms: body.paymentTerms,
      paymentMethod: body.paymentMethod
    });

    workspace.quotes.push(created.quote);
    workspace.quoteVersions.push(created.quoteVersion);
    workspace.quoteLines.push(...created.quoteLines);

    return created;
  });

  sendJson(res, 201, result);
  return true;
}

async function handleClients(req, res) {
  if (!['POST', 'PATCH'].includes(req.method)) return false;
  const body = await readJson(req);
  if (req.method === 'POST') {
    const result = await store.mutate((workspace) => {
      const values = clientValuesFromBody(body, { isNew: true });
      const client = {
        id: makeId('cli'),
        ownerId: ownerIdFor(workspace),
        ...values,
        createdAt: nowIso()
      };
      workspace.clients.push(client);
      const task = createAutomaticTask(workspace, client);
      return { client, task };
    });
    sendJson(res, 201, result);
    return true;
  }

  const id = cleanText(body.id);
  const result = await store.mutate((workspace) => {
    const client = requireRecord(workspace.clients, id, 'Cliente');
    const previous = { ...client };
    const localityWasSent = ['localityId', 'localityName', 'provinceCode', 'province'].some((key) => Object.hasOwn(body, key));
    const merged = { ...client, ...body };
    const values = clientValuesFromBody(merged, {
      isNew: false,
      typeWasSent: Object.hasOwn(body, 'type'),
      localityWasSent
    });
    Object.assign(client, values);
    const task = createAutomaticTask(workspace, client, previous);
    return { client, task };
  });
  sendJson(res, 200, result);
  return true;
}

function existingProjectLines(workspace, project) {
  const lines = workspace.budgetLines.filter((line) => line.projectId === project.id);
  if (lines.length) return lines;
  // Migración en edición: los proyectos antiguos con un único servicio se
  // convierten en una línea histórica sin alterar el importe contratado.
  return [{
    id: makeId('lin'),
    catalogItemId: null,
    lineType: 'legado',
    name: cleanText(project.service, 'Servicio anterior'),
    description: 'Línea creada para mantener compatible un proyecto anterior a la gestión por desglose.',
    basePriceCents: Number(project.budgetCents) || 0,
    agreedPriceCents: Number(project.budgetCents) || 0,
    billingPeriod: null
  }];
}

async function handleProjects(req, res) {
  if (!['POST', 'PATCH'].includes(req.method)) return false;
  const body = await readJson(req);
  if (req.method === 'POST') {
    const result = await store.mutate((workspace) => {
      const id = makeId('pro');
      const { values, lines } = projectValuesFromBody(body, workspace, id);
      const project = { id, ownerId: ownerIdFor(workspace), ...values, createdAt: nowIso() };
      workspace.projects.push(project);
      workspace.budgetLines.push(...lines);
      return { project, budgetLines: lines };
    });
    sendJson(res, 201, result);
    return true;
  }

  const id = cleanText(body.id);
  const result = await store.mutate((workspace) => {
    const project = requireRecord(workspace.projects, id, 'Proyecto');
    const merged = {
      ...project,
      ...body,
      budgetLines: Array.isArray(body.budgetLines) ? body.budgetLines : existingProjectLines(workspace, project)
    };
    const { values, lines } = projectValuesFromBody(merged, workspace, id, { allowUnknownCatalogItems: true });
    if (values.clientId !== project.clientId) {
      assertProjectClientChangeAllowed(workspace, project.id);
    }
    Object.assign(project, values);
    workspace.budgetLines = workspace.budgetLines.filter((line) => line.projectId !== id);
    workspace.budgetLines.push(...lines);
    return { project, budgetLines: lines };
  });
  sendJson(res, 200, result);
  return true;
}

async function handleTasks(req, res) {
  if (!['POST', 'PATCH'].includes(req.method)) return false;
  const body = await readJson(req);
  if (req.method === 'POST') {
    const result = await store.mutate((workspace) => {
      const values = taskValuesFromBody(body, workspace);
      const task = { id: makeId('tar'), ownerId: ownerIdFor(workspace), ...values, createdAt: nowIso() };
      workspace.tasks.push(task);
      return { task };
    });
    sendJson(res, 201, result);
    return true;
  }

  const id = cleanText(body.id);
  const result = await store.mutate((workspace) => {
    const task = requireRecord(workspace.tasks, id, 'Tarea');
    const values = taskValuesFromBody({ ...task, ...body }, workspace);
    Object.assign(task, values);
    return { task };
  });
  sendJson(res, 200, result);
  return true;
}

async function handleNotificationDismiss(req, res) {
  if (req.method !== 'PATCH') return false;
  const body = await readJson(req);
  if (typeof body?.key !== 'string') {
    const error = new Error('Indica la clave del aviso que quieres descartar.');
    error.statusCode = 400;
    throw error;
  }
  const key = cleanText(body.key);
  if (!key) {
    const error = new Error('Indica la clave del aviso que quieres descartar.');
    error.statusCode = 400;
    throw error;
  }

  const result = await store.mutate((workspace) => {
    const activeAlerts = deriveDueAlerts(workspace);
    const matchingAlert = activeAlerts.find((alert) => alert.key === key);
    if (!matchingAlert) {
      const error = new Error('El aviso indicado no es válido o ya no está activo.');
      error.statusCode = 404;
      throw error;
    }

    const timestamp = nowIso();
    const ownerId = ownerIdFor(workspace);
    let notification = workspace.notificationStates.find(
      (state) => state.notificationKey === key && (!state.ownerId || state.ownerId === ownerId)
    );
    if (!notification) {
      notification = {
        id: makeId('not'),
        ownerId,
        notificationKey: key,
        seenAt: timestamp,
        readAt: timestamp,
        dismissedAt: timestamp,
        createdAt: timestamp
      };
      workspace.notificationStates.push(notification);
    } else {
      if (!notification.ownerId) notification.ownerId = ownerId;
      if (!notification.seenAt) notification.seenAt = timestamp;
      if (!notification.dismissedAt) notification.dismissedAt = timestamp;
    }
    return {
      notificationStates: workspace.notificationStates,
      dismissedKey: key
    };
  });
  sendJson(res, 200, result);
  return true;
}

async function handleNotifications(req, res) {
  if (!['POST', 'PATCH'].includes(req.method)) return false;
  const body = await readJson(req);
  const keys = Array.isArray(body.keys) ? [...new Set(body.keys.map((key) => cleanText(key)).filter(Boolean))] : [];
  const result = await store.mutate((workspace) => {
    const timestamp = nowIso();
    const ownerId = ownerIdFor(workspace);
    for (const key of keys) {
      let notification = workspace.notificationStates.find(
        (state) => state.notificationKey === key && (!state.ownerId || state.ownerId === ownerId)
      );
      if (!notification) {
        notification = {
          id: makeId('not'), ownerId, notificationKey: key,
          seenAt: timestamp, readAt: null, dismissedAt: null, createdAt: timestamp
        };
        workspace.notificationStates.push(notification);
      } else {
        if (!notification.ownerId) notification.ownerId = ownerId;
        if (!notification.seenAt) notification.seenAt = timestamp;
      }
      if (req.method === 'PATCH') notification.readAt = timestamp;
    }
    return { notificationStates: workspace.notificationStates };
  });
  sendJson(res, 200, result);
  return true;
}

async function handlePreferences(req, res) {
  if (req.method !== 'PATCH') return false;
  const body = await readJson(req);
  const allowed = new Set([
    'chartPeriod', 'chartGroupBy', 'chartTypeFilter', 'chartLocalityFilter',
    'clientSortKey', 'clientSortDirection'
  ]);
  const result = await store.mutate((workspace) => {
    for (const [key, value] of Object.entries(body)) {
      if (allowed.has(key)) workspace.preferences[key] = cleanText(value);
    }
    return { preferences: workspace.preferences };
  });
  sendJson(res, 200, result);
  return true;
}

async function handleDocumentCollection(req, res, requestUrl) {
  if (req.method !== 'POST') return false;
  const form = await readFormData(req, requestUrl);
  const file = form.get('file');
  if (!(file instanceof File)) {
    sendError(res, 400, 'Selecciona un archivo.');
    return true;
  }

  const fileBuffer = Buffer.from(await file.arrayBuffer());
  const validatedFile = validateUploadedDocumentFile(file, fileBuffer, { maxBytes: MAX_UPLOAD_BYTES });

  const clientId = cleanText(form.get('clientId'));
  const projectId = nullableText(form.get('projectId'));
  const category = cleanText(form.get('category'), 'Documentación del cliente');
  const documentDate = normalizeDate(form.get('documentDate'));
  const externalNumber = nullableText(form.get('externalNumber'));
  const amountCents = parseMoneyToCents(form.get('amount'));
  const source = cleanText(form.get('source'), 'cliente');
  let localFilename = null;

  try {
    const result = await store.mutate(async (workspace) => {
      const { client } = assertClientProjectRelation(workspace, clientId, projectId);
      if (!client) requireRecord(workspace.clients, clientId, 'Cliente');
      const id = makeId('doc');
      localFilename = `${id}-${safeDocumentFilename(file.name)}`;
      await mkdir(DOCUMENT_DIR, { recursive: true });
      await writeFile(join(DOCUMENT_DIR, localFilename), fileBuffer);
      const document = {
        id,
        ownerId: ownerIdFor(workspace),
        clientId,
        projectId,
        name: cleanText(file.name, 'documento'),
        category,
        contentType: validatedFile.mime,
        size: validatedFile.size,
        storageKey: `documents/${localFilename}`,
        localFilename,
        documentDate,
        externalNumber,
        amountCents,
        source,
        createdAt: nowIso()
      };
      workspace.documents.push(document);
      return { document };
    });
    sendJson(res, 201, result);
  } catch (error) {
    if (localFilename) await unlink(join(DOCUMENT_DIR, localFilename)).catch(() => {});
    throw error;
  }
  return true;
}

async function handleDocumentItem(req, res, pathname, searchParams) {
  let id;
  try {
    id = decodeURIComponent(pathname.slice('/api/documents/'.length));
  } catch {
    sendError(res, 400, 'Identificador de documento no válido.');
    return true;
  }
  if (!id) return false;
  if (req.method === 'GET') {
    const workspace = await store.load();
    const document = requireRecord(workspace.documents, id, 'Documento');
    const filePath = await findLocalDocumentFile(DOCUMENT_DIR, document);
    if (!filePath) {
      sendError(res, 404, 'El registro existe, pero el archivo binario no está disponible en storage/documents.');
      return true;
    }
    const info = await stat(filePath);
    const download = searchParams.get('download') === '1';
    res.writeHead(200, {
      'Content-Type': document.contentType || MIME_TYPES.get(extname(filePath).toLowerCase()) || 'application/octet-stream',
      'Content-Length': info.size,
      'Content-Disposition': formatContentDisposition(document.name, download),
      'Cache-Control': 'private, no-store',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'X-Content-Type-Options': 'nosniff'
    });
    createReadStream(filePath).pipe(res);
    return true;
  }
  if (req.method === 'DELETE') {
    const result = await deleteDocumentSafely(store, id);
    sendJson(res, 200, result);
    return true;
  }
  return false;
}

async function handleReset(req, res) {
  if (req.method !== 'POST') return false;
  const body = await readJson(req);
  const workspace = await store.reset(body.confirmation);
  sendJson(res, 200, { ok: true, workspace });
  return true;
}

async function serveStatic(req, res, pathname) {
  if (!['GET', 'HEAD'].includes(req.method)) return false;
  let requested = pathname === '/' ? '/index.html' : pathname;
  try {
    requested = decodeURIComponent(requested);
  } catch {
    sendError(res, 400, 'Ruta no válida.');
    return true;
  }
  const safeRelative = normalize(requested).replace(/^([/\\])+/, '');
  const filePath = resolve(PUBLIC_DIR, safeRelative);
  if (filePath !== PUBLIC_DIR && !filePath.startsWith(`${PUBLIC_DIR}${sep}`)) {
    sendError(res, 403, 'Acceso no permitido.');
    return true;
  }
  let info;
  try {
    info = await stat(filePath);
  } catch {
    if (!extname(pathname)) return serveStatic(req, res, '/index.html');
    return false;
  }
  if (!info.isFile()) return false;
  const extension = extname(filePath).toLowerCase();
  const revalidate = ['.html', '.js', '.mjs', '.css', '.json'].includes(extension);
  res.writeHead(200, {
    'Content-Type': MIME_TYPES.get(extension) || 'application/octet-stream',
    'Content-Length': info.size,
    'Cache-Control': revalidate ? 'no-cache' : 'public, max-age=86400',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin'
  });
  if (req.method === 'HEAD') res.end();
  else createReadStream(filePath).pipe(res);
  return true;
}

const server = http.createServer(async (req, res) => {
  const requestUrl = new URL(req.url || '/', `http://${req.headers.host || `${HOST}:${PORT}`}`);
  const { pathname, searchParams } = requestUrl;
  try {
    if (pathname === '/api/health' && req.method === 'GET') {
      sendJson(res, 200, {
        ok: true,
        dataFile: DATA_FILE,
        backupDir: BACKUP_DIR,
        documentDir: DOCUMENT_DIR,
        municipalities: municipalities.status()
      });
      return;
    }
    if (pathname === '/api/workspace' && req.method === 'GET') {
      sendJson(res, 200, await store.load());
      return;
    }
    if (pathname === '/api/catalog' && req.method === 'GET') {
      sendJson(res, 200, { version: CATALOG_VERSION, categories: CATALOG_CATEGORIES, items: SERVICE_CATALOG });
      return;
    }
    if (pathname === '/api/municipalities' && req.method === 'GET') {
      try {
        const results = await municipalities.search(searchParams.get('q') || '', searchParams.get('limit') || 20);
        sendJson(res, 200, { results, metadata: municipalities.status() });
      } catch (error) {
        sendError(res, 503, `No se pudo consultar la relación oficial de localidades del INE: ${error.message}`);
      }
      return;
    }
    if (pathname === '/api/settings/issuer/logo' && await handleIssuerLogo(req, res, requestUrl)) return;
    if (pathname === '/api/settings/issuer' && await handleIssuerSettings(req, res)) return;
    if (pathname === '/api/business-profile' && await handleBusinessProfile(req, res)) return;
    if (pathname.startsWith('/api/quotes/') && await handleQuoteProjectCreate(req, res, pathname)) return;
    if (pathname.startsWith('/api/quotes/') && await handleQuoteAction(req, res, pathname)) return;
    if (pathname.startsWith('/api/quotes/') && await handleQuoteDraftDelete(req, res, pathname)) return;
    if (pathname.startsWith('/api/quotes/') && await handleQuotePdf(req, res, pathname, searchParams)) return;
    if (pathname.startsWith('/api/quotes/') && await handleQuoteDetail(req, res, pathname)) return;
    if (pathname === '/api/quotes' && await handleQuotes(req, res)) return;
    if (pathname === '/api/clients' && await handleClients(req, res)) return;
    if (pathname === '/api/projects' && await handleProjects(req, res)) return;
    if (pathname === '/api/tasks' && await handleTasks(req, res)) return;
    if (pathname === '/api/notifications/dismiss' && await handleNotificationDismiss(req, res)) return;
    if (pathname === '/api/notifications' && await handleNotifications(req, res)) return;
    if (pathname === '/api/preferences' && await handlePreferences(req, res)) return;
    if (pathname === '/api/documents' && await handleDocumentCollection(req, res, requestUrl)) return;
    if (pathname.startsWith('/api/documents/') && await handleDocumentItem(req, res, pathname, searchParams)) return;
    if (pathname === '/api/admin/reset' && await handleReset(req, res)) return;
    if (pathname.startsWith('/api/')) {
      sendError(res, 404, 'Ruta API no encontrada.');
      return;
    }
    if (await serveStatic(req, res, pathname)) return;
    sendError(res, 404, 'Archivo no encontrado.');
  } catch (error) {
    console.error(error);
    if (res.headersSent) {
      res.destroy();
      return;
    }
    const statusCode = Number(error?.statusCode) || 500;
    if (statusCode === 413) res.setHeader('Connection', 'close');
    sendError(res, statusCode, error instanceof Error ? error.message : 'Error interno.', error?.details || null);
  }
});

await store.initialize();
server.listen(PORT, HOST, () => {
  const address = server.address();
  const actualPort = typeof address === 'object' && address ? address.port : PORT;
  console.log(`IOD CORE disponible en http://${HOST}:${actualPort}`);
  console.log(`Datos: ${DATA_FILE}`);
  console.log(`Documentos: ${DOCUMENT_DIR}`);
});
