import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ISSUER_LOGO_MAX_BYTES,
  emptyIssuerProfile,
  normalizeIssuerProfile,
  validateIssuerProfileInput
} from '../src/shared/issuer.js';
import { normalizeWorkspace, validateIssuerLogoFile } from '../src/server/workspace.js';

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
const JPG_MAGIC = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
const WEBP_MAGIC = Buffer.from([
  0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50
]);

test('emptyIssuerProfile no inventa datos de empresa ni usa IOD CORE o Hortelano como emisor', () => {
  const profile = emptyIssuerProfile();
  assert.equal(profile.personalName, '');
  assert.equal(profile.companyName, '');
  assert.equal(profile.legalName, '');
  assert.equal(profile.taxId, '');
  assert.equal(profile.logo, null);
  assert.equal(profile.updatedAt, null);
});

test('validateIssuerProfileInput acepta perfiles parciales e identificadores internacionales', () => {
  const { values, errors } = validateIssuerProfileInput({
    personalName: 'Elena Ruiz',
    companyName: 'Estudio Sur',
    taxId: 'DE-123456789',
    phone: '+34 600 123 456',
    email: 'elena@example.test',
    website: 'https://example.test'
  }, { rejectUnknown: true });
  assert.deepEqual(errors, {});
  assert.equal(values.personalName, 'Elena Ruiz');
  assert.equal(values.taxId, 'DE-123456789');
  assert.equal(values.website, 'https://example.test');
});

test('validateIssuerProfileInput rechaza email inválido, web insegura y campos desconocidos', () => {
  const { errors } = validateIssuerProfileInput({
    email: 'no-es-un-email',
    website: 'javascript:alert(1)',
    phone: 'abc',
    extraField: 'no permitido'
  }, { rejectUnknown: true });
  assert.ok(errors.email);
  assert.ok(errors.website);
  assert.ok(errors.phone);
  assert.ok(errors._unknown);
});

test('normalizeWorkspace es compatible con workspaces antiguos sin issuerProfile', () => {
  const normalized = normalizeWorkspace({
    clients: [{ id: 'cli_1', name: 'Cliente', status: 'Activo', type: 'Negocio Local' }]
  });
  assert.deepEqual(normalized.issuerProfile, emptyIssuerProfile());
  assert.equal(normalized.clients.length, 1);
  assert.equal(normalizeIssuerProfile({ logo: { filename: '../evil.png', contentType: 'image/png', size: 10 } }).logo, null);
});

test('validateIssuerLogoFile admite PNG/JPG/WebP y rechaza SVG, PDF, corruptos y exceso de tamaño', () => {
  assert.equal(validateIssuerLogoFile({ name: 'logo.png', type: 'image/png', size: PNG_MAGIC.length }, PNG_MAGIC).mime, 'image/png');
  assert.equal(validateIssuerLogoFile({ name: 'logo.jpg', type: 'image/jpeg', size: JPG_MAGIC.length }, JPG_MAGIC).mime, 'image/jpeg');
  assert.equal(validateIssuerLogoFile({ name: 'logo.webp', type: 'image/webp', size: WEBP_MAGIC.length }, WEBP_MAGIC).mime, 'image/webp');

  assert.throws(
    () => validateIssuerLogoFile({ name: 'logo.svg', type: 'image/svg+xml', size: 12 }, Buffer.from('<svg></svg>')),
    /PNG, JPG o WebP/
  );
  assert.throws(
    () => validateIssuerLogoFile({ name: 'doc.pdf', type: 'application/pdf', size: 10 }, Buffer.from('%PDF-1.4\n1')),
    /PNG, JPG o WebP/
  );
  assert.throws(
    () => validateIssuerLogoFile({ name: 'fake.png', type: 'image/png', size: 10 }, Buffer.from('not-a-png!')),
    /no corresponde a un PNG/
  );
  const tooBig = Buffer.alloc(ISSUER_LOGO_MAX_BYTES + 1, 0x89);
  assert.throws(
    () => validateIssuerLogoFile({ name: 'big.png', type: 'image/png', size: tooBig.length }, tooBig),
    /3 MB/
  );
});
