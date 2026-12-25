import { cleanText } from './text.js';

export const ISSUER_LOGO_MAX_BYTES = 3 * 1024 * 1024;
export const ISSUER_LOGO_MIMES = Object.freeze([
  'image/png',
  'image/jpeg',
  'image/webp'
]);

export const ISSUER_TEXT_FIELDS = Object.freeze([
  'personalName',
  'companyName',
  'legalName',
  'taxId',
  'address',
  'postalCode',
  'localityName',
  'province',
  'country',
  'email',
  'phone',
  'website'
]);

const MAX_LENGTHS = Object.freeze({
  personalName: 120,
  companyName: 160,
  legalName: 160,
  taxId: 40,
  address: 200,
  postalCode: 24,
  localityName: 120,
  province: 120,
  country: 120,
  email: 160,
  phone: 40,
  website: 240
});

const ALLOWED_KEYS = new Set(ISSUER_TEXT_FIELDS);
const TAX_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9\s./-]*$/;
const PHONE_PATTERN = /^\+?[0-9][0-9\s().-]*$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function emptyIssuerProfile() {
  return {
    personalName: '',
    companyName: '',
    legalName: '',
    taxId: '',
    address: '',
    postalCode: '',
    localityName: '',
    province: '',
    country: '',
    email: '',
    phone: '',
    website: '',
    logo: null,
    updatedAt: null
  };
}

function normalizeLogoMetadata(logo) {
  if (!logo || typeof logo !== 'object') return null;
  const filename = cleanText(logo.filename);
  const contentType = cleanText(logo.contentType).toLowerCase();
  if (!filename || !ISSUER_LOGO_MIMES.includes(contentType)) return null;
  if (filename.includes('/') || filename.includes('\\') || filename.includes('..')) return null;
  return {
    filename,
    contentType,
    size: Number.isFinite(Number(logo.size)) && Number(logo.size) > 0 ? Math.round(Number(logo.size)) : 0,
    updatedAt: cleanText(logo.updatedAt) || null
  };
}

export function normalizeIssuerProfile(source = null) {
  const base = emptyIssuerProfile();
  if (!source || typeof source !== 'object') return base;
  for (const field of ISSUER_TEXT_FIELDS) {
    base[field] = cleanText(source[field]).slice(0, MAX_LENGTHS[field]);
  }
  base.logo = normalizeLogoMetadata(source.logo);
  base.updatedAt = cleanText(source.updatedAt) || null;
  return base;
}

export function normalizeIssuedIssuerSnapshot(source = null) {
  if (!source || typeof source !== 'object' || Number(source.snapshotVersion) !== 2) {
    return null;
  }
  const normalized = normalizeIssuerProfile(source);
  return {
    snapshotVersion: 2,
    personalName: normalized.personalName,
    companyName: normalized.companyName,
    tradeName: normalized.companyName,
    legalName: normalized.legalName,
    taxId: normalized.taxId,
    address: normalized.address,
    postalCode: normalized.postalCode,
    localityName: normalized.localityName,
    province: normalized.province,
    country: normalized.country,
    email: normalized.email,
    phone: normalized.phone,
    website: normalized.website,
    logo: normalized.logo,
    capturedAt: cleanText(source.capturedAt) || null
  };
}

export function createIssuedIssuerSnapshot(issuerProfile, historicalLogo = null, capturedAt = new Date().toISOString()) {
  const profile = normalizeIssuerProfile(issuerProfile);
  return normalizeIssuedIssuerSnapshot({
    ...profile,
    snapshotVersion: 2,
    logo: historicalLogo ? normalizeLogoMetadata(historicalLogo) : null,
    capturedAt
  });
}

export function validateIssuerProfileInput(input, { rejectUnknown = false } = {}) {
  const errors = {};
  const values = {};

  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { values, errors: { _form: 'El formato de los datos del perfil no es válido.' } };
  }

  if (rejectUnknown) {
    const unknownKeys = Object.keys(input).filter((key) => !ALLOWED_KEYS.has(key));
    if (unknownKeys.length) {
      errors._unknown = `Campos no permitidos en el perfil: ${unknownKeys.join(', ')}.`;
    }
  }

  for (const field of ISSUER_TEXT_FIELDS) {
    if (!Object.hasOwn(input, field)) continue;
    const raw = input[field];
    if (raw !== null && raw !== undefined && typeof raw !== 'string') {
      errors[field] = 'Este campo debe enviarse como texto.';
      continue;
    }
    const cleaned = cleanText(raw);
    if (cleaned.length > MAX_LENGTHS[field]) {
      errors[field] = `No puede superar los ${MAX_LENGTHS[field]} caracteres.`;
      continue;
    }
    if (field === 'taxId' && cleaned && !TAX_ID_PATTERN.test(cleaned)) {
      errors[field] = 'Usa solo letras, números, espacios o separadores (-, ., /).';
      continue;
    }
    if (field === 'email' && cleaned && !EMAIL_PATTERN.test(cleaned)) {
      errors[field] = 'Introduce un correo electrónico válido.';
      continue;
    }
    if (field === 'phone' && cleaned && (!PHONE_PATTERN.test(cleaned) || cleaned.replace(/\D/g, '').length < 6)) {
      errors[field] = 'Introduce un teléfono válido (se permiten prefijos internacionales).';
      continue;
    }
    if (field === 'website' && cleaned) {
      try {
        const parsed = new URL(cleaned);
        if (!['http:', 'https:'].includes(parsed.protocol)) {
          errors[field] = 'La web debe comenzar por https:// o http://.';
          continue;
        }
      } catch {
        errors[field] = 'Introduce una URL válida (por ejemplo, https://tuempresa.com).';
        continue;
      }
    }
    values[field] = cleaned;
  }

  return { values, errors };
}
