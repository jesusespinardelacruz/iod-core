import { catalogItemById } from './catalog.js';
import { normalizeIssuedIssuerSnapshot } from './issuer.js';
import { cleanText } from './text.js';

export const QUOTE_STATUSES = Object.freeze([
  'draft',
  'issued',
  'sent',
  'accepted',
  'rejected'
]);

export const QUOTE_TRANSITIONS = Object.freeze({
  draft: Object.freeze(['issued']),
  issued: Object.freeze(['sent']),
  sent: Object.freeze(['accepted', 'rejected']),
  accepted: Object.freeze([]),
  rejected: Object.freeze([])
});

export function canTransitionQuoteVersion(fromStatus, toStatus) {
  const allowed = QUOTE_TRANSITIONS[fromStatus];
  return Array.isArray(allowed) && allowed.includes(toStatus);
}

export function assertQuoteVersionTransition(fromStatus, toStatus, versionNumber = null) {
  if (!canTransitionQuoteVersion(fromStatus, toStatus)) {
    const versionLabel = versionNumber !== null && versionNumber !== undefined
      ? `la versión ${versionNumber}`
      : 'la versión';
    const error = new Error(`No se puede pasar ${versionLabel} del presupuesto de “${fromStatus}” a “${toStatus}”.`);
    error.statusCode = 409;
    throw error;
  }
}

export const REVISION_SOURCE_STATUSES = Object.freeze([
  'issued',
  'rejected'
]);

export function canReviseQuoteVersion(status) {
  return REVISION_SOURCE_STATUSES.includes(status);
}

export function assertQuoteVersionRevisable(version) {
  const status = version?.status;
  if (!canReviseQuoteVersion(status)) {
    const versionLabel = version?.version !== null && version?.version !== undefined
      ? `la versión ${version.version}`
      : 'la versión actual';
    let detail = `El estado “${status}” no permite revisión.`;
    if (status === 'draft') {
      detail = 'La versión actual ya está en borrador y puede modificarse directamente.';
    } else if (status === 'sent') {
      detail = 'Un presupuesto enviado debe resolverse como aceptado o rechazado antes de poder crear una nueva versión.';
    } else if (status === 'accepted') {
      detail = 'Un presupuesto aceptado representa un acuerdo cerrado y no puede revisarse.';
    }
    const error = new Error(`No se puede crear una nueva versión desde ${versionLabel} del presupuesto. El estado “${status}” no permite revisión. ${detail}`);
    error.statusCode = 409;
    throw error;
  }
}

export const DEFAULT_VAT_RATE = 21;
export const DEFAULT_WITHHOLDING_RATE = 0;
export const WITHHOLDING_PRESETS = Object.freeze([7, 15]);

export function makeQuoteId(prefix) {
  const uuid = typeof globalThis.crypto?.randomUUID === 'function'
    ? globalThis.crypto.randomUUID()
    : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`;
  return `${prefix}_${uuid}`;
}

export function nullableText(value) {
  const text = cleanText(value);
  return text || null;
}

export function nowIso() {
  return new Date().toISOString();
}

export function defaultBusinessProfile(source = null) {
  return {
    tradeName: cleanText(source?.tradeName, 'Hortelano Digital'),
    legalName: cleanText(source?.legalName),
    taxId: cleanText(source?.taxId),
    address: cleanText(source?.address),
    postalCode: cleanText(source?.postalCode),
    localityId: cleanText(source?.localityId),
    localityName: cleanText(source?.localityName, 'Almonaster la Real'),
    province: cleanText(source?.province),
    email: cleanText(source?.email),
    phone: cleanText(source?.phone),
    iban: cleanText(source?.iban)
  };
}

export function createIssuerSnapshot(businessProfile, user = null) {
  const profile = defaultBusinessProfile(businessProfile);
  return {
    tradeName: profile.tradeName,
    legalName: profile.legalName,
    taxId: profile.taxId,
    address: profile.address,
    postalCode: profile.postalCode,
    localityId: profile.localityId,
    localityName: profile.localityName,
    province: profile.province,
    email: cleanText(profile.email, user?.email || ''),
    phone: profile.phone,
    iban: profile.iban
  };
}

export function createClientSnapshot(client) {
  const localityName = cleanText(client?.localityName, cleanText(client?.city));
  return {
    id: cleanText(client?.id),
    name: cleanText(client?.name),
    type: cleanText(client?.type),
    taxId: cleanText(client?.taxId),
    address: cleanText(client?.address),
    postalCode: cleanText(client?.postalCode),
    localityId: cleanText(client?.localityId),
    localityName,
    provinceCode: cleanText(client?.provinceCode),
    province: cleanText(client?.province),
    contact: cleanText(client?.contact),
    email: cleanText(client?.email),
    phone: cleanText(client?.phone)
  };
}

export function formatQuoteNumber(year, sequenceNumber) {
  const y = String(year);
  const seq = Math.max(1, Math.round(Number(sequenceNumber) || 1));
  const padded = String(seq).padStart(4, '0');
  return `PRE-${y}-${padded}`;
}

export function parseQuoteNumber(number) {
  const match = String(number || '').trim().match(/^PRE-(\d{4})-(\d{4,})$/);
  if (!match) return null;
  return {
    year: match[1],
    sequence: Number(match[2])
  };
}

export function nextQuoteNumber(workspace, date = new Date()) {
  if (!workspace.quoteSequences || typeof workspace.quoteSequences !== 'object' || Array.isArray(workspace.quoteSequences)) {
    workspace.quoteSequences = {};
  }
  const d = date instanceof Date ? date : new Date(date);
  const year = String(Number.isNaN(d.getTime()) ? new Date().getFullYear() : d.getFullYear());
  const current = Number(workspace.quoteSequences[year]) || 0;
  const next = current + 1;
  workspace.quoteSequences[year] = next;
  return formatQuoteNumber(year, next);
}

export function calculateQuoteLineTotal(quantity, agreedUnitPriceCents) {
  const q = Math.max(1, Math.round(Number(quantity) || 1));
  const unitPrice = Math.max(0, Math.round(Number(agreedUnitPriceCents) || 0));
  return q * unitPrice;
}

export function calculateQuoteVersionTotals(lines = [], {
  vatEnabled = false,
  vatRate = DEFAULT_VAT_RATE,
  withholdingEnabled = false,
  withholdingRate = DEFAULT_WITHHOLDING_RATE
} = {}) {
  const baseCents = lines.reduce((sum, line) => sum + (Number(line.lineTotalCents) || 0), 0);
  const vEnabled = Boolean(vatEnabled);
  const vRate = Number.isFinite(Number(vatRate)) ? Number(vatRate) : DEFAULT_VAT_RATE;
  const wEnabled = Boolean(withholdingEnabled);
  const wRate = Number.isFinite(Number(withholdingRate)) ? Number(withholdingRate) : DEFAULT_WITHHOLDING_RATE;

  const vatCents = vEnabled ? Math.round((baseCents * vRate) / 100) : 0;
  const withholdingCents = wEnabled ? Math.round((baseCents * wRate) / 100) : 0;
  const totalCents = baseCents + vatCents - withholdingCents;

  return {
    baseCents,
    vatCents,
    withholdingCents,
    totalCents
  };
}

export function isQuoteVersionEditable(status) {
  return status === 'draft';
}

export function assertQuoteVersionEditable(version) {
  if (!isQuoteVersionEditable(version?.status)) {
    const error = new Error(`La versión ${version?.version ?? ''} del presupuesto está en estado “${version?.status}” y no puede modificarse.`);
    error.statusCode = 409;
    throw error;
  }
}

export function updateDraftQuoteVersion(version, updates = {}, options = {}) {
  assertQuoteVersionEditable(version);
  const updated = {
    ...version,
    ...updates,
    updatedAt: nowIso()
  };
  if (options.client) {
    updated.clientSnapshot = createClientSnapshot(options.client);
  } else if (updates.clientSnapshot) {
    updated.clientSnapshot = createClientSnapshot(updates.clientSnapshot);
  }
  if (options.businessProfile) {
    updated.issuerSnapshot = createIssuerSnapshot(options.businessProfile, options.user);
    updated.ibanSnapshot = cleanText(updated.issuerSnapshot.iban);
  } else if (updates.issuerSnapshot) {
    updated.issuerSnapshot = createIssuerSnapshot(updates.issuerSnapshot, options.user);
    updated.ibanSnapshot = cleanText(updated.issuerSnapshot.iban);
  }
  return updated;
}

export function freezeQuoteVersion(version, options = {}) {
  assertQuoteVersionTransition(version?.status, 'issued', version?.version);
  assertQuoteVersionEditable(version);
  const emittedAt = options.emittedAt || nowIso();
  const issueDate = options.issueDate || version.issueDate || emittedAt.slice(0, 10);
  return {
    ...version,
    status: 'issued',
    issueDate,
    validUntil: options.validUntil !== undefined ? nullableText(options.validUntil) : version.validUntil,
    emittedAt,
    updatedAt: emittedAt
  };
}

export function normalizeQuoteLine(input, quoteVersionId = null) {
  const catalogItemId = nullableText(input?.catalogItemId);
  const catalogItem = catalogItemId ? catalogItemById(catalogItemId) : null;
  const name = cleanText(input?.name, catalogItem?.name || '');
  if (!name) {
    const error = new Error('La línea de presupuesto necesita un nombre.');
    error.statusCode = 400;
    throw error;
  }
  const quantity = Math.max(1, Math.round(Number(input?.quantity) || 1));
  const agreedUnitPriceCents = Number.isFinite(Number(input?.agreedUnitPriceCents))
    ? Math.max(0, Math.round(Number(input.agreedUnitPriceCents)))
    : (catalogItem?.basePriceCents ?? 0);
  const rawBase = input?.baseUnitPriceCents ?? catalogItem?.basePriceCents ?? null;
  const baseUnitPriceCents = (rawBase === null || rawBase === undefined || rawBase === '')
    ? null
    : Math.max(0, Math.round(Number(rawBase) || 0));
  const lineTotalCents = quantity * agreedUnitPriceCents;

  return {
    id: cleanText(input?.id) || makeQuoteId('qlin'),
    quoteVersionId: cleanText(quoteVersionId || input?.quoteVersionId),
    catalogItemId,
    lineType: cleanText(input?.lineType, catalogItem?.type || 'otro'),
    name,
    description: cleanText(input?.description, catalogItem?.description || ''),
    quantity,
    baseUnitPriceCents,
    agreedUnitPriceCents,
    lineTotalCents,
    billingPeriod: nullableText(input?.billingPeriod ?? catalogItem?.billingPeriod),
    sortOrder: Number.isFinite(Number(input?.sortOrder)) ? Number(input.sortOrder) : 0,
    createdAt: cleanText(input?.createdAt, nowIso())
  };
}

export function normalizeQuoteVersion(input, lines = []) {
  const vatEnabled = Boolean(input?.vatEnabled);
  const vatRate = Number.isFinite(Number(input?.vatRate)) ? Number(input.vatRate) : DEFAULT_VAT_RATE;
  const withholdingEnabled = Boolean(input?.withholdingEnabled);
  const withholdingRate = Number.isFinite(Number(input?.withholdingRate)) ? Number(input.withholdingRate) : DEFAULT_WITHHOLDING_RATE;

  const versionLines = lines.filter((line) => line.quoteVersionId === input.id);
  const totals = calculateQuoteVersionTotals(versionLines, {
    vatEnabled,
    vatRate,
    withholdingEnabled,
    withholdingRate
  });

  const rawStatus = cleanText(input?.status, 'draft');
  const status = QUOTE_STATUSES.includes(rawStatus) ? rawStatus : 'draft';

  return {
    id: cleanText(input?.id) || makeQuoteId('qver'),
    quoteId: cleanText(input?.quoteId),
    version: Math.max(1, Math.round(Number(input?.version) || 1)),
    status,
    issueDate: nullableText(input?.issueDate),
    validUntil: nullableText(input?.validUntil),
    issuerSnapshot: normalizeIssuedIssuerSnapshot(input?.issuerSnapshot) || defaultBusinessProfile(input?.issuerSnapshot),
    clientSnapshot: createClientSnapshot(input?.clientSnapshot),
    vatEnabled,
    vatRate,
    withholdingEnabled,
    withholdingRate,
    notes: cleanText(input?.notes),
    paymentTerms: cleanText(input?.paymentTerms),
    paymentMethod: cleanText(input?.paymentMethod),
    ibanSnapshot: cleanText(input?.ibanSnapshot, input?.issuerSnapshot?.iban || ''),
    baseCents: totals.baseCents,
    vatCents: totals.vatCents,
    withholdingCents: totals.withholdingCents,
    totalCents: totals.totalCents,
    createdAt: cleanText(input?.createdAt, nowIso()),
    updatedAt: cleanText(input?.updatedAt, nowIso()),
    emittedAt: nullableText(input?.emittedAt)
  };
}

export function normalizeQuote(input, currentVersionRecord = null) {
  const currentVersion = Math.max(1, Math.round(Number(input?.currentVersion) || 1));
  const status = cleanText(currentVersionRecord?.status, cleanText(input?.status, 'draft'));

  return {
    id: cleanText(input?.id) || makeQuoteId('quo'),
    number: cleanText(input?.number),
    clientId: cleanText(input?.clientId),
    currentVersion,
    status: QUOTE_STATUSES.includes(status) ? status : 'draft',
    acceptedVersion: input?.acceptedVersion !== undefined && input?.acceptedVersion !== null
      ? Math.round(Number(input.acceptedVersion))
      : null,
    projectId: nullableText(input?.projectId),
    createdAt: cleanText(input?.createdAt, nowIso()),
    updatedAt: cleanText(input?.updatedAt, nowIso())
  };
}

export function createQuoteWithDraftVersion({
  clientId,
  number,
  businessProfile,
  client,
  user = null,
  lines = [],
  vatEnabled = false,
  vatRate = DEFAULT_VAT_RATE,
  withholdingEnabled = false,
  withholdingRate = DEFAULT_WITHHOLDING_RATE,
  issueDate = null,
  validUntil = null,
  notes = '',
  paymentTerms = '',
  paymentMethod = ''
} = {}) {
  const quoteId = makeQuoteId('quo');
  const versionId = makeQuoteId('qver');
  const now = nowIso();

  const normalizedLines = lines.map((lineInput, index) => normalizeQuoteLine({
    ...lineInput,
    sortOrder: index
  }, versionId));

  const totals = calculateQuoteVersionTotals(normalizedLines, {
    vatEnabled,
    vatRate,
    withholdingEnabled,
    withholdingRate
  });

  const issuerSnapshot = createIssuerSnapshot(businessProfile, user);
  const clientSnapshot = createClientSnapshot(client);

  const quote = {
    id: quoteId,
    number,
    clientId,
    currentVersion: 1,
    status: 'draft',
    acceptedVersion: null,
    projectId: null,
    createdAt: now,
    updatedAt: now
  };

  const quoteVersion = {
    id: versionId,
    quoteId,
    version: 1,
    status: 'draft',
    issueDate: nullableText(issueDate),
    validUntil: nullableText(validUntil),
    issuerSnapshot,
    clientSnapshot,
    vatEnabled: Boolean(vatEnabled),
    vatRate: Number(vatRate),
    withholdingEnabled: Boolean(withholdingEnabled),
    withholdingRate: Number(withholdingRate),
    notes: cleanText(notes),
    paymentTerms: cleanText(paymentTerms),
    paymentMethod: cleanText(paymentMethod),
    ibanSnapshot: cleanText(issuerSnapshot.iban),
    baseCents: totals.baseCents,
    vatCents: totals.vatCents,
    withholdingCents: totals.withholdingCents,
    totalCents: totals.totalCents,
    createdAt: now,
    updatedAt: now,
    emittedAt: null
  };

  return {
    quote,
    quoteVersion,
    quoteLines: normalizedLines
  };
}

export function transitionQuoteVersion(quoteVersion, targetStatus, options = {}) {
  if (!quoteVersion) {
    const error = new Error('No se encontró la versión del presupuesto.');
    error.statusCode = 409;
    throw error;
  }
  assertQuoteVersionTransition(quoteVersion.status, targetStatus, quoteVersion.version);
  const now = options.updatedAt || nowIso();
  return {
    ...quoteVersion,
    status: targetStatus,
    updatedAt: now
  };
}

export function transitionQuote(quote, quoteVersion, targetStatus, options = {}) {
  if (!quote) {
    const error = new Error('Presupuesto no especificado.');
    error.statusCode = 400;
    throw error;
  }
  const updatedVersion = transitionQuoteVersion(quoteVersion, targetStatus, options);
  const now = updatedVersion.updatedAt;

  const updatedQuote = {
    ...quote,
    status: targetStatus,
    acceptedVersion: targetStatus === 'accepted'
      ? (quoteVersion.version ?? quote.currentVersion)
      : (quote.acceptedVersion ?? null),
    projectId: quote.projectId ?? null,
    updatedAt: now
  };

  return {
    quote: updatedQuote,
    quoteVersion: updatedVersion
  };
}

export function sendQuote(quote, quoteVersion, options = {}) {
  return transitionQuote(quote, quoteVersion, 'sent', options);
}

export function acceptQuote(quote, quoteVersion, options = {}) {
  return transitionQuote(quote, quoteVersion, 'accepted', options);
}

export function rejectQuote(quote, quoteVersion, options = {}) {
  return transitionQuote(quote, quoteVersion, 'rejected', options);
}

export function createQuoteRevision({
  quote,
  currentVersionRecord,
  lines = [],
  client,
  businessProfile,
  user = null,
  options = {}
} = {}) {
  if (!quote) {
    const error = new Error('Presupuesto no especificado.');
    error.statusCode = 400;
    throw error;
  }
  if (!currentVersionRecord) {
    const error = new Error('No se encontró la versión actual del presupuesto.');
    error.statusCode = 409;
    throw error;
  }

  assertQuoteVersionRevisable(currentVersionRecord);

  const nextVersionNumber = Math.max(1, Math.round(Number(currentVersionRecord.version) || 1)) + 1;
  const newVersionId = makeQuoteId('qver');
  const now = options.createdAt || nowIso();

  const sourceLines = lines
    .filter((line) => line.quoteVersionId === currentVersionRecord.id)
    .sort((left, right) => (Number(left.sortOrder) || 0) - (Number(right.sortOrder) || 0));

  const linesToClone = sourceLines.length > 0 ? sourceLines : lines;

  const clonedLines = linesToClone.map((line, index) => {
    const quantity = Math.max(1, Math.round(Number(line.quantity) || 1));
    const agreedUnitPriceCents = Math.max(0, Math.round(Number(line.agreedUnitPriceCents) || 0));
    const rawBase = line.baseUnitPriceCents;
    const baseUnitPriceCents = (rawBase === null || rawBase === undefined || rawBase === '')
      ? null
      : Math.max(0, Math.round(Number(rawBase) || 0));
    const lineTotalCents = calculateQuoteLineTotal(quantity, agreedUnitPriceCents);

    return {
      id: makeQuoteId('qlin'),
      quoteVersionId: newVersionId,
      catalogItemId: nullableText(line.catalogItemId),
      lineType: cleanText(line.lineType, 'otro'),
      name: cleanText(line.name),
      description: cleanText(line.description),
      quantity,
      baseUnitPriceCents,
      agreedUnitPriceCents,
      lineTotalCents,
      billingPeriod: nullableText(line.billingPeriod),
      sortOrder: Number.isFinite(Number(line.sortOrder)) ? Number(line.sortOrder) : index,
      createdAt: now
    };
  });

  const vatEnabled = Boolean(currentVersionRecord.vatEnabled);
  const vatRate = Number.isFinite(Number(currentVersionRecord.vatRate))
    ? Number(currentVersionRecord.vatRate)
    : DEFAULT_VAT_RATE;
  const withholdingEnabled = Boolean(currentVersionRecord.withholdingEnabled);
  const withholdingRate = Number.isFinite(Number(currentVersionRecord.withholdingRate))
    ? Number(currentVersionRecord.withholdingRate)
    : DEFAULT_WITHHOLDING_RATE;

  const totals = calculateQuoteVersionTotals(clonedLines, {
    vatEnabled,
    vatRate,
    withholdingEnabled,
    withholdingRate
  });

  const issuerSnapshot = createIssuerSnapshot(businessProfile, user);
  const clientSnapshot = createClientSnapshot(client);

  const newQuoteVersion = {
    id: newVersionId,
    quoteId: quote.id,
    version: nextVersionNumber,
    status: 'draft',
    issueDate: null,
    validUntil: null,
    issuerSnapshot,
    clientSnapshot,
    vatEnabled,
    vatRate,
    withholdingEnabled,
    withholdingRate,
    notes: cleanText(currentVersionRecord.notes),
    paymentTerms: cleanText(currentVersionRecord.paymentTerms),
    paymentMethod: cleanText(currentVersionRecord.paymentMethod),
    ibanSnapshot: cleanText(issuerSnapshot.iban),
    baseCents: totals.baseCents,
    vatCents: totals.vatCents,
    withholdingCents: totals.withholdingCents,
    totalCents: totals.totalCents,
    createdAt: now,
    updatedAt: now,
    emittedAt: null
  };

  const updatedQuote = {
    ...quote,
    currentVersion: nextVersionNumber,
    status: 'draft',
    acceptedVersion: quote.acceptedVersion ?? null,
    projectId: quote.projectId ?? null,
    updatedAt: now
  };

  return {
    quote: updatedQuote,
    quoteVersion: newQuoteVersion,
    quoteLines: clonedLines
  };
}
