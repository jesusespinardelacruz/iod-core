import test from 'node:test';
import assert from 'node:assert/strict';
import { generateQuotePdfBuffer, safeQuotePdfFilename } from '../src/server/quote-pdf.js';

function sampleQuote() {
  return {
    quote: {
      id: 'quo_test_1',
      number: 'PRE-2026-0007',
      clientId: 'cli_1',
      currentVersion: 1,
      status: 'issued',
      projectId: 'pro_1'
    },
    quoteVersion: {
      id: 'qver_1',
      quoteId: 'quo_test_1',
      version: 1,
      status: 'issued',
      issueDate: '2026-09-10',
      validUntil: '2026-10-10',
      issuerSnapshot: {
        tradeName: 'IOD CORE Demo',
        legalName: 'IOD Gestión S.L.',
        taxId: 'B12345678',
        address: 'Calle Mayor 12',
        postalCode: '21620',
        localityName: 'Aracena',
        province: 'Huelva',
        email: 'hola@example.test',
        phone: '600123456',
        iban: 'ES12 0000 0000 0000 0000 0000'
      },
      clientSnapshot: {
        name: 'Café de la Peña & Cía',
        taxId: 'B87654321',
        contact: 'María Núñez',
        address: 'Plaza España 4',
        postalCode: '21001',
        localityName: 'Huelva',
        province: 'Huelva',
        email: 'maria@example.test',
        phone: '611222333'
      },
      vatEnabled: true,
      vatRate: 21,
      withholdingEnabled: true,
      withholdingRate: 15,
      baseCents: 100000,
      vatCents: 21000,
      withholdingCents: 15000,
      totalCents: 106000,
      notes: 'Incluye revisión de diseño y puesta en marcha en español (áéíóúñ).',
      paymentTerms: '50 % al inicio y 50 % a la entrega.',
      paymentMethod: 'Transferencia bancaria',
      ibanSnapshot: 'ES12 0000 0000 0000 0000 0000',
      createdAt: '2026-09-10T10:00:00.000Z'
    },
    quoteLines: [
      {
        id: 'qlin_1',
        quoteVersionId: 'qver_1',
        name: 'Diseño web corporativo',
        description: 'Maquetación responsive y optimización SEO inicial.',
        quantity: 1,
        agreedUnitPriceCents: 75000,
        lineTotalCents: 75000,
        billingPeriod: null,
        sortOrder: 0
      },
      {
        id: 'qlin_2',
        quoteVersionId: 'qver_1',
        name: 'Mantenimiento mensual',
        description: 'Soporte técnico, copias de seguridad y actualización de contenidos.',
        quantity: 1,
        agreedUnitPriceCents: 25000,
        lineTotalCents: 25000,
        billingPeriod: 'mensual',
        sortOrder: 1
      }
    ],
    project: { id: 'pro_1', name: 'Renovación digital 2026', status: 'En curso' }
  };
}

test('safeQuotePdfFilename genera un nombre seguro y reconocible', () => {
  assert.equal(safeQuotePdfFilename('PRE-2026-0007'), 'IOD-CORE-Presupuesto-PRE-2026-0007.pdf');
  assert.equal(safeQuotePdfFilename('../PRE/2026\\0007?x=1'), 'IOD-CORE-Presupuesto-PRE-2026-0007-x-1.pdf');
  assert.equal(safeQuotePdfFilename(''), 'IOD-CORE-Presupuesto-sin-numero.pdf');
});

test('generateQuotePdfBuffer genera un PDF válido sin mutar los datos de entrada', async () => {
  const input = sampleQuote();
  const snapshotBefore = JSON.stringify(input);
  const buffer = await generateQuotePdfBuffer(input);

  assert.ok(Buffer.isBuffer(buffer));
  assert.ok(buffer.length > 500);
  assert.equal(buffer.subarray(0, 5).toString('latin1'), '%PDF-');
  assert.match(buffer.toString('latin1'), /%%EOF/);
  assert.equal(JSON.stringify(input), snapshotBefore);
});

test('generateQuotePdfBuffer soporta presupuestos multipágina con muchas partidas', async () => {
  const input = sampleQuote();
  input.quoteLines = Array.from({ length: 42 }, (_, index) => ({
    id: `qlin_${index}`,
    quoteVersionId: 'qver_1',
    name: `Partida comercial número ${index + 1}`,
    description: 'Descripción extensa de la partida para validar saltos de página, repetición de cabeceras y ausencia de recortes.',
    quantity: 2,
    agreedUnitPriceCents: 12500,
    lineTotalCents: 25000,
    billingPeriod: null,
    sortOrder: index
  }));

  const buffer = await generateQuotePdfBuffer(input);
  assert.equal(buffer.subarray(0, 5).toString('latin1'), '%PDF-');
  const pageCount = (buffer.toString('latin1').match(/\/Type\s*\/Page\b/g) || []).length;
  assert.ok(pageCount >= 2, `Se esperaban varias páginas y se generó ${pageCount}.`);
});

test('generateQuotePdfBuffer gestiona presupuestos sin líneas y sin campos opcionales', async () => {
  const buffer = await generateQuotePdfBuffer({
    quote: { id: 'quo_empty', number: 'PRE-2026-0099', currentVersion: 1, status: 'draft' },
    quoteVersion: {
      id: 'qver_empty',
      quoteId: 'quo_empty',
      version: 1,
      status: 'draft',
      issuerSnapshot: {},
      clientSnapshot: { name: 'Cliente Básico' },
      vatEnabled: false,
      withholdingEnabled: false,
      baseCents: 0,
      vatCents: 0,
      withholdingCents: 0,
      totalCents: 0,
      notes: '',
      paymentTerms: '',
      paymentMethod: '',
      createdAt: '2026-09-10T10:00:00.000Z'
    },
    quoteLines: []
  });
  assert.equal(buffer.subarray(0, 5).toString('latin1'), '%PDF-');
  assert.match(buffer.toString('latin1'), /%%EOF/);
  assert.ok(!buffer.toString('latin1').includes('/Author (IOD CORE)'), 'No debe usar IOD CORE como emisor por defecto.');
});

test('generateQuotePdfBuffer admite issuerProfile opcional para la futura Fase 3 sin mutar el presupuesto', async () => {
  const input = sampleQuote();
  input.quoteVersion.issuerSnapshot = {};
  const snapshotBefore = JSON.stringify(input);
  const buffer = await generateQuotePdfBuffer({
    ...input,
    issuerProfile: {
      personalName: 'Ana Pérez',
      companyName: 'Estudio Norte S.L.',
      taxId: 'B99999999',
      address: 'Av. Constitución 10',
      email: 'ana@example.test',
      phone: '600999888',
      website: 'https://example.test'
    }
  });
  assert.equal(buffer.subarray(0, 5).toString('latin1'), '%PDF-');
  assert.match(buffer.toString('latin1'), /%%EOF/);
  assert.equal(JSON.stringify(input), snapshotBefore);
});

test('generateQuotePdfBuffer sustituye los valores heredados del emisor por iod-mng-black.png y omite el estado', async () => {
  const input = sampleQuote();
  input.quoteVersion.status = 'draft';
  input.quoteVersion.issuerSnapshot = {
    tradeName: 'Hortelano Digital',
    localityName: 'Almonaster la Real'
  };
  const buffer = await generateQuotePdfBuffer(input);
  const raw = buffer.toString('latin1');
  assert.equal(buffer.subarray(0, 5).toString('latin1'), '%PDF-');
  assert.ok(!raw.includes('/Author (Hortelano Digital)'), 'No debe usar Hortelano Digital como autor.');
  assert.ok(!raw.includes('Hortelano Digital'), 'No debe imprimir Hortelano Digital en la cabecera.');
  assert.ok(!raw.includes('Almonaster la Real'), 'No debe imprimir Almonaster la Real en la cabecera.');
  assert.ok(!raw.includes('Borrador'), 'No debe mostrar el estado en la caja de presupuesto.');
  assert.ok(!raw.includes('Estado'), 'No debe mostrar la etiqueta Estado en la caja de presupuesto.');
});

test('createIssuedIssuerSnapshot conserva todos los campos empresariales y la referencia de logo sin mutación', async () => {
  const { createIssuedIssuerSnapshot, normalizeIssuedIssuerSnapshot } = await import('../src/shared/issuer.js');
  const { normalizeQuoteVersion } = await import('../src/shared/quotes.js');

  const snapshot = createIssuedIssuerSnapshot(
    {
      personalName: 'Elena Ruiz',
      companyName: 'Estudio Sur',
      legalName: 'Estudio Sur Diseño S.L.',
      taxId: 'B12345678',
      address: 'Calle Nueva 5',
      postalCode: '21001',
      localityName: 'Huelva',
      province: 'Huelva',
      country: 'España',
      email: 'hola@example.test',
      phone: '+34 600 111 222',
      website: 'https://example.test'
    },
    { filename: 'abc123.png', contentType: 'image/png', size: 1200, updatedAt: '2026-12-25T10:00:00.000Z' },
    '2026-12-25T12:00:00.000Z'
  );

  assert.equal(snapshot.snapshotVersion, 2);
  assert.equal(snapshot.companyName, 'Estudio Sur');
  assert.equal(snapshot.legalName, 'Estudio Sur Diseño S.L.');
  assert.equal(snapshot.country, 'España');
  assert.equal(snapshot.website, 'https://example.test');
  assert.equal(snapshot.logo.filename, 'abc123.png');

  const roundTripped = normalizeQuoteVersion({
    id: 'qver_v2snap',
    quoteId: 'quo_1',
    version: 1,
    status: 'issued',
    issuerSnapshot: snapshot
  });
  assert.deepEqual(normalizeIssuedIssuerSnapshot(roundTripped.issuerSnapshot), snapshot);
});
