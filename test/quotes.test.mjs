import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  WORKSPACE_SCHEMA_VERSION,
  emptyWorkspace,
  normalizeWorkspace,
  defaultBusinessProfile,
  createIssuerSnapshot,
  createClientSnapshot,
  formatQuoteNumber,
  nextQuoteNumber,
  calculateQuoteLineTotal,
  calculateQuoteVersionTotals,
  normalizeQuoteLine,
  createQuoteWithDraftVersion,
  isQuoteVersionEditable,
  assertQuoteVersionEditable,
  updateDraftQuoteVersion,
  freezeQuoteVersion,
  QUOTE_TRANSITIONS,
  canTransitionQuoteVersion,
  assertQuoteVersionTransition,
  transitionQuoteVersion,
  transitionQuote,
  sendQuote,
  acceptQuote,
  rejectQuote,
  REVISION_SOURCE_STATUSES,
  canReviseQuoteVersion,
  assertQuoteVersionRevisable,
  createQuoteRevision
} from '../src/server/workspace.js';
import { inspectWorkspaceFile } from '../scripts/check-data.mjs';

function makeTestClient() {
  return {
    id: 'cli_test_1',
    name: 'Restaurante El Romerito',
    type: 'Hostelería',
    taxId: 'B12345678',
    address: 'Calle Mayor 10',
    postalCode: '21350',
    localityId: '21004',
    localityName: 'Almonaster la Real',
    provinceCode: '21',
    province: 'Huelva',
    contact: 'Juan Pérez',
    email: 'juan@elromerito.es',
    phone: '611223344',
    status: 'Activo',
    nextAction: '',
    nextActionDate: '',
    createdAt: '2026-09-01T10:00:00.000Z'
  };
}

test('1. workspace v3 vacío contiene las colecciones y perfil correctos sin datos demo', () => {
  const ws = emptyWorkspace({ name: 'Hortelano', email: 'hola@hortelano.digital' });
  assert.equal(ws.schemaVersion, 3);
  assert.deepEqual(ws.quotes, []);
  assert.deepEqual(ws.quoteVersions, []);
  assert.deepEqual(ws.quoteLines, []);
  assert.deepEqual(ws.quoteSequences, {});
  assert.equal(ws.demo, false);
  assert.equal(ws.businessProfile.tradeName, 'Hortelano Digital');
  assert.equal(ws.businessProfile.localityName, 'Almonaster la Real');
});

test('2. normalización/migración de workspace v2 a v3 añade nuevas estructuras y conserva datos', () => {
  const v2Source = {
    schemaVersion: 2,
    user: { name: 'Admin', email: 'admin@test.es' },
    clients: [
      { id: 'c1', name: 'Bar Central', type: 'Hostelería', city: 'Aracena', status: 'Activo' }
    ],
    projects: [
      { id: 'p1', clientId: 'c1', name: 'Proyecto Web', budgetCents: 44900, status: 'En curso' }
    ],
    tasks: [],
    documents: [],
    budgetLines: [
      { id: 'l1', projectId: 'p1', name: 'Tu web', agreedPriceCents: 44900 }
    ],
    notificationStates: [],
    preferences: {}
  };

  const migrated = normalizeWorkspace(v2Source);
  assert.equal(migrated.schemaVersion, 3);
  assert.equal(migrated.clients.length, 1);
  assert.equal(migrated.clients[0].name, 'Bar Central');
  assert.equal(migrated.clients[0].taxId, '');
  assert.equal(migrated.clients[0].address, '');
  assert.equal(migrated.clients[0].postalCode, '');
  assert.deepEqual(migrated.quotes, []);
  assert.deepEqual(migrated.quoteVersions, []);
  assert.deepEqual(migrated.quoteLines, []);
  assert.deepEqual(migrated.quoteSequences, {});
  assert.equal(migrated.businessProfile.tradeName, 'Hortelano Digital');
});

test('3. conservación íntegra de proyectos y budgetLines existentes', () => {
  const ws = normalizeWorkspace({
    schemaVersion: 2,
    clients: [{ id: 'c1', name: 'Cliente 1', type: 'Turismo' }],
    projects: [{ id: 'p1', clientId: 'c1', name: 'Pack Digital', budgetCents: 0 }],
    budgetLines: [
      { id: 'l1', projectId: 'p1', name: 'WhatsApp listo', agreedPriceCents: 9900 },
      { id: 'l2', projectId: 'p1', name: 'Que te encuentren', agreedPriceCents: 19900 }
    ]
  });
  assert.equal(ws.projects.length, 1);
  assert.equal(ws.budgetLines.length, 2);
  assert.equal(ws.projects[0].budgetCents, 29800);
  assert.equal(ws.projects[0].service, 'WhatsApp listo, Que te encuentren');
});

test('4. businessProfile inicial sin datos inventados', () => {
  const profile = defaultBusinessProfile();
  assert.equal(profile.tradeName, 'Hortelano Digital');
  assert.equal(profile.localityName, 'Almonaster la Real');
  assert.equal(profile.legalName, '');
  assert.equal(profile.taxId, '');
  assert.equal(profile.address, '');
  assert.equal(profile.postalCode, '');
  assert.equal(profile.localityId, '');
  assert.equal(profile.province, '');
  assert.equal(profile.email, '');
  assert.equal(profile.phone, '');
  assert.equal(profile.iban, '');
});

test('5. numeración de presupuesto con formato PRE-AAAA-NNNN', () => {
  const number = formatQuoteNumber(2026, 1);
  assert.equal(number, 'PRE-2026-0001');
  assert.match(number, /^PRE-\d{4}-\d{4}$/);
  assert.equal(formatQuoteNumber(2026, 42), 'PRE-2026-0042');
});

test('6. secuencias de numeración independientes por año', () => {
  const ws = emptyWorkspace();
  const num2026_1 = nextQuoteNumber(ws, new Date('2026-01-15'));
  const num2026_2 = nextQuoteNumber(ws, new Date('2026-02-20'));
  const num2027_1 = nextQuoteNumber(ws, new Date('2027-01-01'));
  const num2026_3 = nextQuoteNumber(ws, new Date('2026-03-10'));

  assert.equal(num2026_1, 'PRE-2026-0001');
  assert.equal(num2026_2, 'PRE-2026-0002');
  assert.equal(num2027_1, 'PRE-2027-0001');
  assert.equal(num2026_3, 'PRE-2026-0003');
  assert.equal(ws.quoteSequences['2026'], 3);
  assert.equal(ws.quoteSequences['2027'], 1);
});

test('7. no reutilización de numeración incluso si se borran presupuestos', () => {
  const ws = emptyWorkspace();
  const num1 = nextQuoteNumber(ws, new Date('2026-05-01'));
  const num2 = nextQuoteNumber(ws, new Date('2026-05-02'));
  assert.equal(num1, 'PRE-2026-0001');
  assert.equal(num2, 'PRE-2026-0002');

  // Simulamos eliminación de presupuestos del workspace
  ws.quotes = [];
  // La secuencia persiste
  const num3 = nextQuoteNumber(ws, new Date('2026-05-03'));
  assert.equal(num3, 'PRE-2026-0003');
});

test('8. creación de quote y versión inicial en estado draft', () => {
  const client = makeTestClient();
  const bp = defaultBusinessProfile();
  const { quote, quoteVersion, quoteLines } = createQuoteWithDraftVersion({
    clientId: client.id,
    number: 'PRE-2026-0001',
    businessProfile: bp,
    client,
    lines: [{ catalogItemId: 'pack-whatsapp-listo', quantity: 1, agreedUnitPriceCents: 9900 }]
  });

  assert.equal(quote.status, 'draft');
  assert.equal(quote.currentVersion, 1);
  assert.equal(quote.number, 'PRE-2026-0001');
  assert.equal(quoteVersion.status, 'draft');
  assert.equal(quoteVersion.version, 1);
  assert.equal(quoteLines.length, 1);
});

test('9. quoteLine construida desde catálogo maestro', () => {
  const line = normalizeQuoteLine({
    catalogItemId: 'pack-que-te-encuentren',
    quantity: 1
  });
  assert.equal(line.name, 'Que te encuentren');
  assert.equal(line.lineType, 'pack');
  assert.equal(line.baseUnitPriceCents, 19900);
  assert.equal(line.agreedUnitPriceCents, 19900);
  assert.equal(line.lineTotalCents, 19900);
});

test('10. quoteLine personalizada tipo otro', () => {
  const line = normalizeQuoteLine({
    lineType: 'otro',
    name: 'Consultoría estratégica local',
    description: 'Sesión de 3 horas presenciales',
    quantity: 1,
    baseUnitPriceCents: null,
    agreedUnitPriceCents: 15000
  });
  assert.equal(line.catalogItemId, null);
  assert.equal(line.lineType, 'otro');
  assert.equal(line.name, 'Consultoría estratégica local');
  assert.equal(line.baseUnitPriceCents, null);
  assert.equal(line.agreedUnitPriceCents, 15000);
  assert.equal(line.lineTotalCents, 15000);
});

test('11. cálculo de quantity e importe total de la línea', () => {
  assert.equal(calculateQuoteLineTotal(3, 5000), 15000);
  const line = normalizeQuoteLine({
    name: 'Cuentas de correo adicionales',
    quantity: 4,
    agreedUnitPriceCents: 3000
  });
  assert.equal(line.quantity, 4);
  assert.equal(line.agreedUnitPriceCents, 3000);
  assert.equal(line.lineTotalCents, 12000);
});

test('12. cálculo sin IVA y sin IRPF', () => {
  const lines = [{ lineTotalCents: 10000 }];
  const totals = calculateQuoteVersionTotals(lines, {
    vatEnabled: false,
    withholdingEnabled: false
  });
  assert.equal(totals.baseCents, 10000);
  assert.equal(totals.vatCents, 0);
  assert.equal(totals.withholdingCents, 0);
  assert.equal(totals.totalCents, 10000);
});

test('13. cálculo con solo IVA activo (21 % por defecto)', () => {
  const lines = [{ lineTotalCents: 10000 }];
  const totals = calculateQuoteVersionTotals(lines, {
    vatEnabled: true,
    vatRate: 21,
    withholdingEnabled: false
  });
  assert.equal(totals.baseCents, 10000);
  assert.equal(totals.vatCents, 2100);
  assert.equal(totals.withholdingCents, 0);
  assert.equal(totals.totalCents, 12100);
});

test('14. cálculo con solo IRPF activo (15 %)', () => {
  const lines = [{ lineTotalCents: 10000 }];
  const totals = calculateQuoteVersionTotals(lines, {
    vatEnabled: false,
    withholdingEnabled: true,
    withholdingRate: 15
  });
  assert.equal(totals.baseCents, 10000);
  assert.equal(totals.vatCents, 0);
  assert.equal(totals.withholdingCents, 1500);
  assert.equal(totals.totalCents, 8500);
});

test('15. cálculo combinado IVA (21 %) e IRPF (15 %)', () => {
  const lines = [{ lineTotalCents: 10000 }];
  const totals = calculateQuoteVersionTotals(lines, {
    vatEnabled: true,
    vatRate: 21,
    withholdingEnabled: true,
    withholdingRate: 15
  });
  assert.equal(totals.baseCents, 10000);
  assert.equal(totals.vatCents, 2100);
  assert.equal(totals.withholdingCents, 1500);
  assert.equal(totals.totalCents, 10600);
});

test('16. cálculo con IRPF al 7 %', () => {
  const lines = [{ lineTotalCents: 20000 }];
  const totals = calculateQuoteVersionTotals(lines, {
    vatEnabled: true,
    vatRate: 21,
    withholdingEnabled: true,
    withholdingRate: 7
  });
  assert.equal(totals.baseCents, 20000);
  assert.equal(totals.vatCents, 4200);
  assert.equal(totals.withholdingCents, 1400);
  assert.equal(totals.totalCents, 22800);
});

test('17. cálculo con IRPF al 15 %', () => {
  const lines = [{ lineTotalCents: 20000 }];
  const totals = calculateQuoteVersionTotals(lines, {
    vatEnabled: true,
    vatRate: 21,
    withholdingEnabled: true,
    withholdingRate: 15
  });
  assert.equal(totals.baseCents, 20000);
  assert.equal(totals.vatCents, 4200);
  assert.equal(totals.withholdingCents, 3000);
  assert.equal(totals.totalCents, 21200);
});

test('18. cálculo con IRPF a porcentaje personalizado (ej. 19 %)', () => {
  const lines = [{ lineTotalCents: 10000 }];
  const totals = calculateQuoteVersionTotals(lines, {
    vatEnabled: true,
    vatRate: 21,
    withholdingEnabled: true,
    withholdingRate: 19
  });
  assert.equal(totals.baseCents, 10000);
  assert.equal(totals.vatCents, 2100);
  assert.equal(totals.withholdingCents, 1900);
  assert.equal(totals.totalCents, 10200);
});

test('19. snapshot del emisor conserva los datos fiscales de Hortelano Digital', () => {
  const bp = defaultBusinessProfile({
    tradeName: 'Hortelano Digital',
    legalName: 'Jesús Espinar',
    taxId: '12345678Z',
    localityName: 'Almonaster la Real',
    iban: 'ES0000000000000000000000'
  });
  const snapshot = createIssuerSnapshot(bp, { email: 'jesus@hortelano.digital' });
  assert.equal(snapshot.tradeName, 'Hortelano Digital');
  assert.equal(snapshot.legalName, 'Jesús Espinar');
  assert.equal(snapshot.taxId, '12345678Z');
  assert.equal(snapshot.email, 'jesus@hortelano.digital');
  assert.equal(snapshot.iban, 'ES0000000000000000000000');
});

test('20. snapshot del cliente conserva los datos de la ficha al emitir', () => {
  const client = makeTestClient();
  const snapshot = createClientSnapshot(client);
  assert.equal(snapshot.id, 'cli_test_1');
  assert.equal(snapshot.name, 'Restaurante El Romerito');
  assert.equal(snapshot.taxId, 'B12345678');
  assert.equal(snapshot.address, 'Calle Mayor 10');
  assert.equal(snapshot.postalCode, '21350');
  assert.equal(snapshot.localityName, 'Almonaster la Real');
});

test('21. snapshot de línea conserva precios y textos pactados', () => {
  const line = normalizeQuoteLine({
    catalogItemId: 'pack-whatsapp-listo',
    name: 'WhatsApp Business Restaurante',
    description: 'Configuración personalizada con catálogo',
    quantity: 1,
    baseUnitPriceCents: 9900,
    agreedUnitPriceCents: 8500
  });
  assert.equal(line.name, 'WhatsApp Business Restaurante');
  assert.equal(line.description, 'Configuración personalizada con catálogo');
  assert.equal(line.baseUnitPriceCents, 9900);
  assert.equal(line.agreedUnitPriceCents, 8500);
  assert.equal(line.lineTotalCents, 8500);
});

test('22. cambiar el catálogo no altera versiones de presupuesto existentes', () => {
  const client = makeTestClient();
  const bp = defaultBusinessProfile();
  const { quoteVersion, quoteLines } = createQuoteWithDraftVersion({
    clientId: client.id,
    number: 'PRE-2026-0001',
    businessProfile: bp,
    client,
    lines: [{ catalogItemId: 'pack-whatsapp-listo', quantity: 1, agreedUnitPriceCents: 9900 }]
  });

  // La línea tiene su propio snapshot inmutable
  assert.equal(quoteLines[0].agreedUnitPriceCents, 9900);
  assert.equal(quoteLines[0].lineTotalCents, 9900);
  assert.equal(quoteVersion.baseCents, 9900);
});

test('23. cambiar el cliente posteriormente no altera el snapshot existente en la versión', () => {
  const client = makeTestClient();
  const bp = defaultBusinessProfile();
  const { quoteVersion } = createQuoteWithDraftVersion({
    clientId: client.id,
    number: 'PRE-2026-0001',
    businessProfile: bp,
    client,
    lines: [{ catalogItemId: 'pack-whatsapp-listo', quantity: 1, agreedUnitPriceCents: 9900 }]
  });

  // Modificamos el cliente original
  client.name = 'Nuevo Nombre Hostelería SL';
  client.taxId = 'B99999999';

  // El snapshot del presupuesto sigue intacto
  assert.equal(quoteVersion.clientSnapshot.name, 'Restaurante El Romerito');
  assert.equal(quoteVersion.clientSnapshot.taxId, 'B12345678');
});

test('24. una versión draft puede modificarse', () => {
  assert.equal(isQuoteVersionEditable('draft'), true);
  assert.doesNotThrow(() => assertQuoteVersionEditable({ version: 1, status: 'draft' }));
});

test('25. una versión emitida o aceptada es inmutable a nivel de dominio', () => {
  for (const status of ['issued', 'sent', 'accepted', 'rejected']) {
    assert.equal(isQuoteVersionEditable(status), false);
    assert.throws(
      () => assertQuoteVersionEditable({ version: 1, status }),
      (err) => err.statusCode === 409 && /no puede modificarse/i.test(err.message)
    );
  }
});

test('26. reset del workspace elimina las nuevas entidades y restaura businessProfile', () => {
  const ws = emptyWorkspace({ name: 'Admin', email: 'admin@test.es' });
  ws.businessProfile.legalName = 'Modificado';
  ws.quotes.push({ id: 'quo_1', number: 'PRE-2026-0001' });
  ws.quoteVersions.push({ id: 'qver_1', quoteId: 'quo_1' });
  ws.quoteLines.push({ id: 'qlin_1', quoteVersionId: 'qver_1' });
  ws.quoteSequences['2026'] = 5;

  const resetWs = emptyWorkspace(ws.user);
  assert.deepEqual(resetWs.quotes, []);
  assert.deepEqual(resetWs.quoteVersions, []);
  assert.deepEqual(resetWs.quoteLines, []);
  assert.deepEqual(resetWs.quoteSequences, {});
  assert.equal(resetWs.businessProfile.legalName, '');
  assert.equal(resetWs.businessProfile.tradeName, 'Hortelano Digital');
});

test('27. no existen datos de demostración tras crear o resetear el workspace', () => {
  const ws = emptyWorkspace();
  assert.equal(ws.demo, false);
  assert.equal(ws.clients.length, 0);
  assert.equal(ws.projects.length, 0);
  assert.equal(ws.tasks.length, 0);
  assert.equal(ws.documents.length, 0);
  assert.equal(ws.budgetLines.length, 0);
  assert.equal(ws.quotes.length, 0);
  assert.equal(ws.quoteVersions.length, 0);
  assert.equal(ws.quoteLines.length, 0);
  assert.deepEqual(ws.quoteSequences, {});
});

test('28. las versiones en draft permiten actualizar snapshots de cliente y emisor', () => {
  const client = makeTestClient();
  const bp = defaultBusinessProfile({ tradeName: 'Hortelano Digital', taxId: '12345678Z' });
  const { quoteVersion } = createQuoteWithDraftVersion({
    clientId: client.id,
    number: 'PRE-2026-0001',
    businessProfile: bp,
    client
  });

  assert.equal(quoteVersion.status, 'draft');
  assert.equal(quoteVersion.clientSnapshot.name, 'Restaurante El Romerito');

  // Actualización de snapshot de cliente mientras sigue en draft
  const updatedClient = { ...client, name: 'Restaurante El Romerito Renovado', address: 'Nueva Calle 20' };
  const vUpdatedClient = updateDraftQuoteVersion(quoteVersion, {}, { client: updatedClient });
  assert.equal(vUpdatedClient.clientSnapshot.name, 'Restaurante El Romerito Renovado');
  assert.equal(vUpdatedClient.clientSnapshot.address, 'Nueva Calle 20');

  // Actualización de snapshot de emisor mientras sigue en draft
  const updatedBp = { ...bp, iban: 'ES1122334455667788990011' };
  const vUpdatedBp = updateDraftQuoteVersion(vUpdatedClient, {}, { businessProfile: updatedBp });
  assert.equal(vUpdatedBp.issuerSnapshot.iban, 'ES1122334455667788990011');
  assert.equal(vUpdatedBp.ibanSnapshot, 'ES1122334455667788990011');
});

test('29. pasar a issued congela la versión e impide cualquier modificación posterior', () => {
  const client = makeTestClient();
  const bp = defaultBusinessProfile();
  const { quoteVersion } = createQuoteWithDraftVersion({
    clientId: client.id,
    number: 'PRE-2026-0001',
    businessProfile: bp,
    client,
    lines: [{ catalogItemId: 'pack-whatsapp-listo', quantity: 1, agreedUnitPriceCents: 9900 }]
  });

  const issuedVersion = freezeQuoteVersion(quoteVersion, {
    issueDate: '2026-09-07',
    validUntil: '2026-10-07'
  });

  assert.equal(issuedVersion.status, 'issued');
  assert.equal(issuedVersion.issueDate, '2026-09-07');
  assert.equal(issuedVersion.validUntil, '2026-10-07');
  assert.ok(issuedVersion.emittedAt);

  // Intentar modificar snapshots tras emitir lanza error 409
  assert.throws(
    () => updateDraftQuoteVersion(issuedVersion, {}, { client: { ...client, name: 'Otro Nombre' } }),
    (err) => err.statusCode === 409 && /no puede modificarse/i.test(err.message)
  );

  // Intentar congelar de nuevo lanza error 409
  assert.throws(
    () => freezeQuoteVersion(issuedVersion),
    (err) => err.statusCode === 409
  );

  // Para todos los estados issued en adelante (issued, sent, accepted, rejected) no se permite modificar
  for (const status of ['issued', 'sent', 'accepted', 'rejected']) {
    const versionAtStatus = { ...issuedVersion, status };
    assert.throws(
      () => updateDraftQuoteVersion(versionAtStatus, { notes: 'Modificación no permitida' }),
      (err) => err.statusCode === 409
    );
    assert.throws(
      () => assertQuoteVersionEditable(versionAtStatus),
      (err) => err.statusCode === 409
    );
  }
});

test('30. check-data es estrictamente de solo lectura y no modifica archivos workspace v2 en disco', async () => {
  const tempDir = await mkdtemp(join(tmpdir(), 'check-data-test-'));
  const tempFile = join(tempDir, 'workspace-v2.json');

  const v2Data = {
    schemaVersion: 2,
    user: { name: 'Admin', email: 'admin@test.es' },
    clients: [
      {
        id: 'cli_1',
        name: 'Cliente Prueba V2',
        type: 'Hostelería',
        status: 'Activo',
        createdAt: '2026-09-01T10:00:00.000Z'
      }
    ],
    projects: [
      {
        id: 'pro_1',
        clientId: 'cli_1',
        name: 'Proyecto V2',
        budgetCents: 9900,
        status: 'En curso'
      }
    ],
    tasks: [],
    documents: [],
    budgetLines: [
      {
        id: 'lin_1',
        projectId: 'pro_1',
        name: 'Servicio Base',
        agreedPriceCents: 9900
      }
    ],
    notificationStates: [],
    preferences: {
      chartPeriod: 'months',
      chartGroupBy: 'type',
      chartTypeFilter: 'all',
      chartLocalityFilter: 'all',
      clientSortKey: 'createdAt',
      clientSortDirection: 'desc'
    },
    demo: false
  };

  const initialJson = `${JSON.stringify(v2Data, null, 2)}\n`;
  await writeFile(tempFile, initialJson, 'utf8');

  try {
    // 1. Ejecución vía función directa de check-data
    const report = await inspectWorkspaceFile(tempFile);
    assert.equal(report.schemaVersion, 2, 'Informa del schemaVersion del archivo en disco (v2)');
    assert.deepEqual(report.issues, [], 'No reporta errores de integridad');
    assert.ok(report.warnings.some((w) => w.includes('schemaVersion en disco es 2')), 'Advierte de compatibilidad en memoria');

    const contentAfterInspect = await readFile(tempFile, 'utf8');
    assert.equal(contentAfterInspect, initialJson, 'El archivo en disco permanece idéntico tras inspectWorkspaceFile');

    // 2. Ejecución vía proceso hijo CLI (scripts/check-data.mjs) con DATA_FILE apuntando al temporal
    const cliResult = spawnSync(process.execPath, [resolve(fileURLToPath(new URL('..', import.meta.url)), 'scripts/check-data.mjs')], {
      env: { ...process.env, DATA_FILE: tempFile },
      encoding: 'utf8'
    });

    assert.equal(cliResult.status, 0, `CLI check-data debe salir con 0. Stderr: ${cliResult.stderr}`);
    const cliReport = JSON.parse(cliResult.stdout);
    assert.equal(cliReport.schemaVersion, 2);
    assert.deepEqual(cliReport.issues, []);

    const contentAfterCli = await readFile(tempFile, 'utf8');
    assert.equal(contentAfterCli, initialJson, 'El archivo en disco permanece idéntico tras la ejecución de check-data por CLI');

    const parsedOnDisk = JSON.parse(contentAfterCli);
    assert.equal(parsedOnDisk.schemaVersion, 2, 'El schemaVersion en disco NO se ha migrado a v3');
    assert.equal(parsedOnDisk.quotes, undefined, 'No se han inyectado colecciones v3 persistentes');
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test('31. transición issued -> sent cambia estado a sent, mantiene versión, líneas, importes, snapshots y emittedAt', () => {
  const client = makeTestClient();
  const bp = defaultBusinessProfile();
  const { quote, quoteVersion, quoteLines } = createQuoteWithDraftVersion({
    clientId: client.id,
    number: 'PRE-2026-0001',
    businessProfile: bp,
    client,
    lines: [{ catalogItemId: 'pack-whatsapp-listo', quantity: 1, agreedUnitPriceCents: 9900 }]
  });

  const issuedVersion = freezeQuoteVersion(quoteVersion, {
    issueDate: '2026-09-08',
    validUntil: '2026-10-08',
    emittedAt: '2026-09-08T10:00:00.000Z'
  });
  quote.status = 'issued';

  const { quote: sentQuote, quoteVersion: sentVersion } = sendQuote(quote, issuedVersion);

  assert.equal(sentQuote.status, 'sent');
  assert.equal(sentVersion.status, 'sent');
  assert.equal(sentQuote.currentVersion, 1);
  assert.equal(sentVersion.version, 1);
  assert.equal(sentQuote.acceptedVersion, null);
  assert.equal(sentQuote.projectId, null);

  // Inmutabilidad económica y de snapshots
  assert.equal(sentVersion.emittedAt, '2026-09-08T10:00:00.000Z');
  assert.equal(sentVersion.baseCents, issuedVersion.baseCents);
  assert.equal(sentVersion.vatCents, issuedVersion.vatCents);
  assert.equal(sentVersion.withholdingCents, issuedVersion.withholdingCents);
  assert.equal(sentVersion.totalCents, issuedVersion.totalCents);
  assert.deepEqual(sentVersion.issuerSnapshot, issuedVersion.issuerSnapshot);
  assert.deepEqual(sentVersion.clientSnapshot, issuedVersion.clientSnapshot);
  assert.equal(sentVersion.ibanSnapshot, issuedVersion.ibanSnapshot);
  assert.equal(quoteLines.length, 1);
  assert.equal(quoteLines[0].lineTotalCents, 9900);
});

test('32. transición sent -> accepted fija acceptedVersion = currentVersion, mantiene projectId = null y no crea proyectos', () => {
  const client = makeTestClient();
  const bp = defaultBusinessProfile();
  const { quote, quoteVersion } = createQuoteWithDraftVersion({
    clientId: client.id,
    number: 'PRE-2026-0001',
    businessProfile: bp,
    client,
    lines: [{ catalogItemId: 'pack-whatsapp-listo', quantity: 1, agreedUnitPriceCents: 9900 }]
  });

  const issuedVersion = freezeQuoteVersion(quoteVersion, {
    issueDate: '2026-09-08',
    emittedAt: '2026-09-08T10:00:00.000Z'
  });
  quote.status = 'issued';

  const { quote: sentQuote, quoteVersion: sentVersion } = sendQuote(quote, issuedVersion);
  const { quote: acceptedQuote, quoteVersion: acceptedVersion } = acceptQuote(sentQuote, sentVersion);

  assert.equal(acceptedQuote.status, 'accepted');
  assert.equal(acceptedVersion.status, 'accepted');
  assert.equal(acceptedQuote.acceptedVersion, 1);
  assert.equal(acceptedQuote.currentVersion, 1);
  assert.equal(acceptedQuote.projectId, null);
  assert.equal(acceptedVersion.emittedAt, '2026-09-08T10:00:00.000Z');
  assert.equal(acceptedVersion.totalCents, issuedVersion.totalCents);
  assert.deepEqual(acceptedVersion.clientSnapshot, issuedVersion.clientSnapshot);
});

test('33. transición sent -> rejected mantiene acceptedVersion = null y projectId = null', () => {
  const client = makeTestClient();
  const bp = defaultBusinessProfile();
  const { quote, quoteVersion } = createQuoteWithDraftVersion({
    clientId: client.id,
    number: 'PRE-2026-0002',
    businessProfile: bp,
    client,
    lines: [{ catalogItemId: 'pack-whatsapp-listo', quantity: 1, agreedUnitPriceCents: 9900 }]
  });

  const issuedVersion = freezeQuoteVersion(quoteVersion, {
    issueDate: '2026-09-08',
    emittedAt: '2026-09-08T10:00:00.000Z'
  });
  quote.status = 'issued';

  const { quote: sentQuote, quoteVersion: sentVersion } = sendQuote(quote, issuedVersion);
  const { quote: rejectedQuote, quoteVersion: rejectedVersion } = rejectQuote(sentQuote, sentVersion);

  assert.equal(rejectedQuote.status, 'rejected');
  assert.equal(rejectedVersion.status, 'rejected');
  assert.equal(rejectedQuote.acceptedVersion, null);
  assert.equal(rejectedQuote.currentVersion, 1);
  assert.equal(rejectedQuote.projectId, null);
  assert.equal(rejectedVersion.emittedAt, '2026-09-08T10:00:00.000Z');
  assert.equal(rejectedVersion.totalCents, issuedVersion.totalCents);
  assert.deepEqual(rejectedVersion.clientSnapshot, issuedVersion.clientSnapshot);
});

test('34. matriz de transiciones inválidas lanza error 409', () => {
  // Verificación de QUOTE_TRANSITIONS
  assert.deepEqual(QUOTE_TRANSITIONS.draft, ['issued']);
  assert.deepEqual(QUOTE_TRANSITIONS.issued, ['sent']);
  assert.deepEqual(QUOTE_TRANSITIONS.sent, ['accepted', 'rejected']);
  assert.deepEqual(QUOTE_TRANSITIONS.accepted, []);
  assert.deepEqual(QUOTE_TRANSITIONS.rejected, []);

  // Lista de todas las transiciones inválidas
  const invalidTransitions = [
    ['draft', 'sent'],
    ['draft', 'accepted'],
    ['draft', 'rejected'],
    ['draft', 'draft'],
    ['issued', 'accepted'],
    ['issued', 'rejected'],
    ['issued', 'draft'],
    ['issued', 'issued'],
    ['sent', 'issued'],
    ['sent', 'draft'],
    ['sent', 'sent'],
    ['accepted', 'sent'],
    ['accepted', 'rejected'],
    ['accepted', 'issued'],
    ['accepted', 'draft'],
    ['accepted', 'accepted'],
    ['rejected', 'sent'],
    ['rejected', 'accepted'],
    ['rejected', 'issued'],
    ['rejected', 'draft'],
    ['rejected', 'rejected']
  ];

  for (const [from, to] of invalidTransitions) {
    assert.equal(canTransitionQuoteVersion(from, to), false, `canTransitionQuoteVersion(${from}, ${to}) debe ser false`);
    assert.throws(
      () => assertQuoteVersionTransition(from, to, 1),
      (err) => err.statusCode === 409 && err.message.includes(`de “${from}” a “${to}”`),
      `Transición ${from} -> ${to} debe lanzar 409`
    );

    const dummyQuote = { id: 'quo_test', currentVersion: 1, status: from, acceptedVersion: null, projectId: null };
    const dummyVersion = { id: 'qver_test', quoteId: 'quo_test', version: 1, status: from };
    assert.throws(
      () => transitionQuote(dummyQuote, dummyVersion, to),
      (err) => err.statusCode === 409,
      `transitionQuote(${from} -> ${to}) debe lanzar 409`
    );
  }
});

test('35. edición de versiones en estado sent, accepted y rejected lanza 409 a nivel de dominio', () => {
  for (const status of ['sent', 'accepted', 'rejected']) {
    assert.equal(isQuoteVersionEditable(status), false);
    assert.throws(
      () => assertQuoteVersionEditable({ version: 1, status }),
      (err) => err.statusCode === 409 && /no puede modificarse/i.test(err.message)
    );
    assert.throws(
      () => updateDraftQuoteVersion({ version: 1, status }, { notes: 'Intento de edición' }),
      (err) => err.statusCode === 409 && /no puede modificarse/i.test(err.message)
    );
  }
});

test('36. REVISION_SOURCE_STATUSES y validaciones de revisión (issued y rejected permitidos; draft, sent y accepted devuelven 409)', () => {
  assert.deepEqual(REVISION_SOURCE_STATUSES, ['issued', 'rejected']);

  for (const status of ['issued', 'rejected']) {
    assert.equal(canReviseQuoteVersion(status), true);
    assert.doesNotThrow(() => assertQuoteVersionRevisable({ version: 1, status }));
  }

  for (const status of ['draft', 'sent', 'accepted']) {
    assert.equal(canReviseQuoteVersion(status), false);
    assert.throws(
      () => assertQuoteVersionRevisable({ version: 1, status }),
      (err) => err.statusCode === 409 && /no permite revisión/i.test(err.message)
    );
  }

  const client = makeTestClient();
  const bp = defaultBusinessProfile();
  const dummyQuote = {
    id: 'quo_1',
    number: 'PRE-2026-0001',
    currentVersion: 1,
    status: 'draft'
  };

  for (const status of ['draft', 'sent', 'accepted']) {
    const version = {
      id: 'qver_1',
      quoteId: 'quo_1',
      version: 1,
      status
    };

    assert.throws(
      () => createQuoteRevision({
        quote: { ...dummyQuote, status },
        currentVersionRecord: version,
        client,
        businessProfile: bp
      }),
      (err) => err.statusCode === 409
    );
  }
});

test('37. revisión desde issued crea v2 draft, incrementa currentVersion, conserva id y number, y deja v1 intacta', () => {
  const client = makeTestClient();
  const bp = defaultBusinessProfile();
  const { quote, quoteVersion, quoteLines } = createQuoteWithDraftVersion({
    clientId: client.id,
    number: 'PRE-2026-0001',
    businessProfile: bp,
    client,
    lines: [{ catalogItemId: 'pack-whatsapp-listo', quantity: 1, agreedUnitPriceCents: 9900 }]
  });

  const issuedV1 = freezeQuoteVersion(quoteVersion, {
    issueDate: '2026-09-08',
    validUntil: '2026-10-08',
    emittedAt: '2026-09-08T10:00:00.000Z'
  });
  quote.status = 'issued';

  const v1CloneBeforeRevise = JSON.parse(JSON.stringify(issuedV1));
  const v1LinesCloneBeforeRevise = JSON.parse(JSON.stringify(quoteLines));

  const { quote: revisedQuote, quoteVersion: v2, quoteLines: v2Lines } = createQuoteRevision({
    quote,
    currentVersionRecord: issuedV1,
    lines: quoteLines,
    client,
    businessProfile: bp
  });

  // quote actualizado
  assert.equal(revisedQuote.id, quote.id);
  assert.equal(revisedQuote.number, 'PRE-2026-0001');
  assert.equal(revisedQuote.currentVersion, 2);
  assert.equal(revisedQuote.status, 'draft');
  assert.equal(revisedQuote.acceptedVersion, null);
  assert.equal(revisedQuote.projectId, null);

  // nueva versión v2
  assert.notEqual(v2.id, issuedV1.id);
  assert.equal(v2.quoteId, quote.id);
  assert.equal(v2.version, 2);
  assert.equal(v2.status, 'draft');
  assert.equal(v2.issueDate, null);
  assert.equal(v2.validUntil, null);
  assert.equal(v2.emittedAt, null);
  assert.equal(v2.totalCents, issuedV1.totalCents);
  assert.equal(v2Lines.length, 1);
  assert.notEqual(v2Lines[0].id, quoteLines[0].id);
  assert.equal(v2Lines[0].quoteVersionId, v2.id);

  // v1 permanece estrictamente intacta
  assert.deepEqual(issuedV1, v1CloneBeforeRevise);
  assert.deepEqual(quoteLines, v1LinesCloneBeforeRevise);
});

test('38. revisión desde sent devuelve 409 y desde rejected genera v2 draft', () => {
  const client = makeTestClient();
  const bp = defaultBusinessProfile();

  const {
    quote,
    quoteVersion,
    quoteLines
  } = createQuoteWithDraftVersion({
    clientId: client.id,
    number: 'PRE-2026-0001',
    businessProfile: bp,
    client,
    lines: [{
      catalogItemId: 'pack-whatsapp-listo',
      quantity: 1,
      agreedUnitPriceCents: 9900
    }]
  });

  const issuedV1 = freezeQuoteVersion(quoteVersion, {
    emittedAt: '2026-09-08T10:00:00.000Z'
  });

  const {
    quote: sentQuote,
    quoteVersion: sentVersion
  } = sendQuote(
    { ...quote, status: 'issued' },
    issuedV1
  );

  // Un presupuesto enviado debe resolverse antes como aceptado o rechazado.
  assert.throws(
    () => createQuoteRevision({
      quote: sentQuote,
      currentVersionRecord: sentVersion,
      lines: quoteLines,
      client,
      businessProfile: bp
    }),
    (err) =>
      err.statusCode === 409 &&
      /no permite revisión/i.test(err.message)
  );

  const {
    quote: rejectedQuote,
    quoteVersion: rejectedVersion
  } = rejectQuote(sentQuote, sentVersion);

  const revised = createQuoteRevision({
    quote: rejectedQuote,
    currentVersionRecord: rejectedVersion,
    lines: quoteLines,
    client,
    businessProfile: bp
  });

  assert.equal(revised.quote.currentVersion, 2);
  assert.equal(revised.quote.status, 'draft');
  assert.equal(revised.quoteVersion.version, 2);
  assert.equal(revised.quoteVersion.status, 'draft');

  // La versión histórica queda rechazada e intacta.
  assert.equal(rejectedVersion.status, 'rejected');
  assert.equal(rejectedVersion.version, 1);
});

test('39. clonación de líneas en v2 genera nuevos IDs, conserva textos y precios pactados históricos incluso si el catálogo cambia, y recalcula totales', () => {
  const client = makeTestClient();
  const bp = defaultBusinessProfile();

  const customLine = {
    catalogItemId: 'pack-whatsapp-listo',
    lineType: 'pack',
    name: 'Nombre Histórico Negociado',
    description: 'Descripción acordada con cliente',
    quantity: 3,
    baseUnitPriceCents: 9900,
    agreedUnitPriceCents: 7500,
    lineTotalCents: 22500,
    billingPeriod: 'año',
    sortOrder: 0
  };

  const { quote, quoteVersion } = createQuoteWithDraftVersion({
    clientId: client.id,
    number: 'PRE-2026-0001',
    businessProfile: bp,
    client,
    vatEnabled: true,
    vatRate: 21,
    withholdingEnabled: true,
    withholdingRate: 15,
    lines: [customLine]
  });

  const issuedV1 = freezeQuoteVersion(quoteVersion, { emittedAt: '2026-09-08T10:00:00.000Z' });
  const originalLine = { ...customLine, id: 'qlin_v1_orig', quoteVersionId: issuedV1.id };

  const { quoteVersion: v2, quoteLines: v2Lines } = createQuoteRevision({
    quote: { ...quote, status: 'issued' },
    currentVersionRecord: issuedV1,
    lines: [originalLine],
    client,
    businessProfile: bp
  });

  assert.equal(v2Lines.length, 1);
  const newLine = v2Lines[0];
  assert.notEqual(newLine.id, originalLine.id);
  assert.equal(newLine.quoteVersionId, v2.id);
  assert.equal(newLine.catalogItemId, 'pack-whatsapp-listo');
  assert.equal(newLine.name, 'Nombre Histórico Negociado');
  assert.equal(newLine.description, 'Descripción acordada con cliente');
  assert.equal(newLine.quantity, 3);
  assert.equal(newLine.baseUnitPriceCents, 9900);
  assert.equal(newLine.agreedUnitPriceCents, 7500);
  assert.equal(newLine.lineTotalCents, 22500);
  assert.equal(newLine.billingPeriod, 'año');
  assert.equal(newLine.sortOrder, 0);

  // Totales recalculados a partir de las líneas
  assert.equal(v2.baseCents, 22500);
  assert.equal(v2.vatCents, 4725);
  assert.equal(v2.withholdingCents, 3375);
  assert.equal(v2.totalCents, 23850);
});

test('40. v2 toma snapshots actualizados del cliente y del emisor sin modificar los snapshots originales de v1', () => {
  const initialClient = makeTestClient();
  const initialBp = defaultBusinessProfile({ legalName: 'Emisor Original', taxId: '11111111A' });

  const { quote, quoteVersion, quoteLines } = createQuoteWithDraftVersion({
    clientId: initialClient.id,
    number: 'PRE-2026-0001',
    businessProfile: initialBp,
    client: initialClient,
    lines: [{ catalogItemId: 'pack-whatsapp-listo', quantity: 1, agreedUnitPriceCents: 9900 }]
  });

  const issuedV1 = freezeQuoteVersion(quoteVersion, { emittedAt: '2026-09-08T10:00:00.000Z' });

  // Cambios posteriores en cliente y perfil emisor
  const updatedClient = { ...initialClient, name: 'Restaurante Romerito 2.0', address: 'Avenida Nueva 50' };
  const updatedBp = { ...initialBp, legalName: 'Hortelano Emisor Renovado', iban: 'ES99887766554433221100' };

  const { quoteVersion: v2 } = createQuoteRevision({
    quote: { ...quote, status: 'issued' },
    currentVersionRecord: issuedV1,
    lines: quoteLines,
    client: updatedClient,
    businessProfile: updatedBp
  });

  // v2 tiene los nuevos snapshots
  assert.equal(v2.clientSnapshot.name, 'Restaurante Romerito 2.0');
  assert.equal(v2.clientSnapshot.address, 'Avenida Nueva 50');
  assert.equal(v2.issuerSnapshot.legalName, 'Hortelano Emisor Renovado');
  assert.equal(v2.ibanSnapshot, 'ES99887766554433221100');

  // v1 conserva íntegros sus snapshots originales
  assert.equal(issuedV1.clientSnapshot.name, 'Restaurante El Romerito');
  assert.equal(issuedV1.clientSnapshot.address, 'Calle Mayor 10');
  assert.equal(issuedV1.issuerSnapshot.legalName, 'Emisor Original');
});

test('41. issueDate, validUntil y emittedAt en v2 inician estrictamente en null', () => {
  const client = makeTestClient();
  const bp = defaultBusinessProfile();

  const { quote, quoteVersion, quoteLines } = createQuoteWithDraftVersion({
    clientId: client.id,
    number: 'PRE-2026-0001',
    businessProfile: bp,
    client,
    lines: [{ catalogItemId: 'pack-whatsapp-listo', quantity: 1, agreedUnitPriceCents: 9900 }]
  });

  const issuedV1 = freezeQuoteVersion(quoteVersion, {
    issueDate: '2026-09-08',
    validUntil: '2026-10-08',
    emittedAt: '2026-09-08T10:00:00.000Z'
  });

  const { quoteVersion: v2 } = createQuoteRevision({
    quote: { ...quote, status: 'issued' },
    currentVersionRecord: issuedV1,
    lines: quoteLines,
    client,
    businessProfile: bp
  });

  assert.equal(v2.issueDate, null);
  assert.equal(v2.validUntil, null);
  assert.equal(v2.emittedAt, null);
});

test('42. revisión de presupuestos no consume secuencias de numeración en workspace.quoteSequences', () => {
  const ws = emptyWorkspace();
  const client = makeTestClient();
  const bp = defaultBusinessProfile();

  const num1 = nextQuoteNumber(ws, new Date('2026-09-01'));
  assert.equal(num1, 'PRE-2026-0001');
  assert.equal(ws.quoteSequences['2026'], 1);

  const { quote, quoteVersion, quoteLines } = createQuoteWithDraftVersion({
    clientId: client.id,
    number: num1,
    businessProfile: bp,
    client,
    lines: [{ catalogItemId: 'pack-whatsapp-listo', quantity: 1, agreedUnitPriceCents: 9900 }]
  });
  const issuedV1 = freezeQuoteVersion(quoteVersion, { emittedAt: '2026-09-08T10:00:00.000Z' });

  // Crear revisión
  const { quote: qRev } = createQuoteRevision({
    quote: { ...quote, status: 'issued' },
    currentVersionRecord: issuedV1,
    lines: quoteLines,
    client,
    businessProfile: bp
  });

  assert.equal(qRev.number, 'PRE-2026-0001');
  assert.equal(ws.quoteSequences['2026'], 1, 'quoteSequences no debe incrementarse tras revisión');

  // Crear otro presupuesto posterior debe obtener PRE-2026-0002
  const num2 = nextQuoteNumber(ws, new Date('2026-09-02'));
  assert.equal(num2, 'PRE-2026-0002');
  assert.equal(ws.quoteSequences['2026'], 2);
});

test('43. editar v2 en draft no altera v1 (inmutabilidad estricta de v1)', () => {
  const client = makeTestClient();
  const bp = defaultBusinessProfile();

  const { quote, quoteVersion, quoteLines } = createQuoteWithDraftVersion({
    clientId: client.id,
    number: 'PRE-2026-0001',
    businessProfile: bp,
    client,
    lines: [{ catalogItemId: 'pack-whatsapp-listo', quantity: 1, agreedUnitPriceCents: 9900 }]
  });

  const issuedV1 = freezeQuoteVersion(quoteVersion, {
    issueDate: '2026-09-08',
    validUntil: '2026-10-08',
    emittedAt: '2026-09-08T10:00:00.000Z'
  });

  const { quote: qRev, quoteVersion: v2 } = createQuoteRevision({
    quote: { ...quote, status: 'issued' },
    currentVersionRecord: issuedV1,
    lines: quoteLines,
    client,
    businessProfile: bp
  });

  // v2 es editable
  assert.equal(isQuoteVersionEditable(v2.status), true);
  const updatedV2 = updateDraftQuoteVersion(v2, { notes: 'Notas modificadas en v2' });
  assert.equal(updatedV2.notes, 'Notas modificadas en v2');

  // v1 sigue inmutable
  assert.equal(isQuoteVersionEditable(issuedV1.status), false);
  assert.equal(issuedV1.notes, '');
  assert.throws(
    () => updateDraftQuoteVersion(issuedV1, { notes: 'No permitido' }),
    (err) => err.statusCode === 409
  );
});

test('44. tras rechazar v1, v2 puede emitirse, enviarse y aceptarse fijando acceptedVersion = 2 sin alterar v1', () => {
  const client = makeTestClient();
  const bp = defaultBusinessProfile();

  const { quote, quoteVersion, quoteLines } = createQuoteWithDraftVersion({
    clientId: client.id,
    number: 'PRE-2026-0001',
    businessProfile: bp,
    client,
    lines: [{
      catalogItemId: 'pack-whatsapp-listo',
      quantity: 1,
      agreedUnitPriceCents: 9900
    }]
  });

  const issuedV1 = freezeQuoteVersion(quoteVersion, {
    issueDate: '2026-09-08',
    validUntil: '2026-10-08',
    emittedAt: '2026-09-08T10:00:00.000Z'
  });

  const {
    quote: sentQ1,
    quoteVersion: sentV1
  } = sendQuote(
    { ...quote, status: 'issued' },
    issuedV1
  );

  const {
    quote: rejectedQ1,
    quoteVersion: rejectedV1
  } = rejectQuote(sentQ1, sentV1);

  const v1BeforeRevision = JSON.parse(JSON.stringify(rejectedV1));
  const v1LinesBeforeRevision = JSON.parse(JSON.stringify(quoteLines));

  // La revisión nace únicamente después del rechazo.
  const {
    quote: revisedQuote,
    quoteVersion: v2
  } = createQuoteRevision({
    quote: rejectedQ1,
    currentVersionRecord: rejectedV1,
    lines: quoteLines,
    client,
    businessProfile: bp
  });

  const issuedV2 = freezeQuoteVersion(v2, {
    issueDate: '2026-09-09',
    emittedAt: '2026-09-09T12:00:00.000Z'
  });

  const {
    quote: sentQ2,
    quoteVersion: sentV2
  } = sendQuote(
    { ...revisedQuote, status: 'issued' },
    issuedV2
  );

  const {
    quote: acceptedQ2,
    quoteVersion: acceptedV2
  } = acceptQuote(sentQ2, sentV2);

  assert.equal(acceptedQ2.currentVersion, 2);
  assert.equal(acceptedQ2.status, 'accepted');
  assert.equal(acceptedQ2.acceptedVersion, 2);
  assert.equal(acceptedQ2.projectId, null);

  assert.equal(acceptedV2.status, 'accepted');
  assert.equal(acceptedV2.version, 2);

  // v1 permanece exactamente como fue rechazada.
  assert.deepEqual(rejectedV1, v1BeforeRevision);
  assert.deepEqual(quoteLines, v1LinesBeforeRevision);
  assert.equal(rejectedV1.status, 'rejected');
  assert.equal(rejectedV1.version, 1);
  assert.equal(rejectedV1.emittedAt, '2026-09-08T10:00:00.000Z');
});
