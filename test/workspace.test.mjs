import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  WorkspaceStore, assertClientProjectRelation, assertProjectClientChangeAllowed, clientValuesFromBody,
  deleteDocumentSafely, detectDocumentMimeFromBytes, emptyWorkspace, findLocalDocumentFile, formatContentDisposition,
  normalizeBudgetLines, normalizeWorkspace, projectValuesFromBody, recoverStagedDocumentDeletions, RESET_CONFIRMATION,
  taskValuesFromBody, validateUploadedDocumentFile
} from '../src/server/workspace.js';
import { inspectWorkspaceData, inspectWorkspaceFile } from '../scripts/check-data.mjs';

function baseClient() {
  return {
    name: 'Casa Sierra', type: 'Turismo', contact: '', email: '', phone: '', status: 'Activo',
    nextAction: '', nextActionDate: '', localityId: '21007', localityName: 'Aracena',
    provinceCode: '21', province: 'Huelva'
  };
}

test('el workspace inicial queda vacío y sin contenido de demostración', () => {
  const workspace = emptyWorkspace({ name: 'Onelia', email: 'onelia@example.test' });
  for (const key of ['clients', 'projects', 'tasks', 'documents', 'budgetLines', 'quotes', 'quoteVersions', 'quoteLines', 'notificationStates']) assert.deepEqual(workspace[key], []);
  assert.deepEqual(workspace.quoteSequences, {});
  assert.equal(workspace.schemaVersion, 3);
  assert.equal(workspace.businessProfile.tradeName, 'Hortelano Digital');
  assert.equal(workspace.businessProfile.localityName, 'Almonaster la Real');
  assert.equal(workspace.demo, false);
  assert.equal(workspace.user.name, 'Onelia');
});

test('el cliente solo admite las cuatro categorías y una localidad INE coherente', () => {
  assert.equal(clientValuesFromBody(baseClient(), { isNew: true }).type, 'Turismo');
  assert.throws(() => clientValuesFromBody({ ...baseClient(), type: 'Yoga' }, { isNew: true }), /tipo de negocio/i);
  assert.throws(() => clientValuesFromBody({ ...baseClient(), localityId: '28079', provinceCode: '21' }, { isNew: true }), /no coincide/i);
});

test('el presupuesto acepta varios servicios, extras y Otro, evita duplicados y calcula el total', () => {
  const workspace = emptyWorkspace();
  workspace.clients.push({ id: 'c1', ...baseClient() });
  const input = [
    { catalogItemId: 'pack-whatsapp-listo', lineType: 'pack', name: 'ignorado', agreedPriceCents: 9500 },
    { catalogItemId: 'pack-que-te-encuentren', lineType: 'pack', agreedPriceCents: 19000 },
    { catalogItemId: 'extra-seccion-web', lineType: 'extra', agreedPriceCents: 5000 },
    { catalogItemId: 'extra-rescate-digital', lineType: 'extra', agreedPriceCents: 16000 },
    { catalogItemId: null, lineType: 'otro', name: 'Sesión de acompañamiento', description: 'Personalizado', basePriceCents: null, agreedPriceCents: 7500 }
  ];
  const result = projectValuesFromBody({ clientId: 'c1', name: 'Proyecto', status: 'En curso', budgetLines: input }, workspace, 'p1');
  assert.equal(result.lines.length, 5);
  assert.equal(result.values.budgetCents, 57000);
  assert.equal(result.lines[0].basePriceCents, 9900);
  assert.equal(result.lines[0].agreedPriceCents, 9500);
  assert.throws(() => normalizeBudgetLines([input[0], input[0]], workspace, 'p1'), /dos veces/i);
  assert.throws(() => normalizeBudgetLines([{ catalogItemId: null, lineType: 'otro', name: 'Otro', agreedPriceCents: 0 }], workspace, 'p1'), /mayor que cero/i);
  assert.throws(() => normalizeBudgetLines([{ catalogItemId: 'extra-fotografia', lineType: 'extra', agreedPriceCents: 0 }], workspace, 'p1'), /mayor que cero/i);
  assert.equal(normalizeBudgetLines([{ catalogItemId: 'diagnostico-chequeo-express', lineType: 'diagnostico', agreedPriceCents: 0 }], workspace, 'p1')[0].agreedPriceCents, 0);
});

test('los proyectos antiguos con un único servicio se conservan y se pueden migrar al editarlos', () => {
  const workspace = normalizeWorkspace({
    user: { name: 'Onelia', email: '' },
    clients: [{ id: 'c1', name: 'Cliente', type: 'Anterior', city: 'Aracena', status: 'Activo', createdAt: '2025-01-01T00:00:00.000Z' }],
    projects: [{ id: 'p1', clientId: 'c1', name: 'Antiguo', service: 'Servicio único', budgetCents: 12300, status: 'En curso', createdAt: '2025-01-01T00:00:00.000Z' }]
  });
  assert.equal(workspace.projects[0].service, 'Servicio único');
  assert.equal(workspace.projects[0].budgetCents, 12300);
  assert.equal(workspace.budgetLines.length, 0);

  const migrated = projectValuesFromBody({
    ...workspace.projects[0],
    budgetLines: [{
      catalogItemId: null,
      lineType: 'legado',
      name: workspace.projects[0].service,
      description: 'Línea histórica',
      basePriceCents: workspace.projects[0].budgetCents,
      agreedPriceCents: workspace.projects[0].budgetCents
    }]
  }, workspace, 'p1', { allowUnknownCatalogItems: true });
  assert.equal(migrated.values.service, 'Servicio único');
  assert.equal(migrated.values.budgetCents, 12300);
  assert.equal(migrated.lines[0].lineType, 'legado');
});

test('el restablecimiento exige la frase exacta, borra datos, documentos y copias y conserva el perfil', async () => {
  const root = await mkdtemp(join(tmpdir(), 'hortelano-reset-'));
  const dataFile = join(root, 'data', 'workspace.json');
  const backupDir = join(root, 'data', 'backups');
  const documentDir = join(root, 'storage', 'documents');
  await mkdir(backupDir, { recursive: true });
  await mkdir(documentDir, { recursive: true });
  const initial = emptyWorkspace({ name: 'Onelia', email: 'onelia@example.test' });
  initial.clients.push({ id: 'c1', ...baseClient(), createdAt: new Date().toISOString() });
  initial.documents.push({ id: 'd1', clientId: 'c1', name: 'prueba.png', localFilename: 'd1-prueba.png' });
  await writeFile(dataFile, JSON.stringify(initial));
  await writeFile(join(backupDir, 'workspace-old.json'), '{}');
  await writeFile(join(documentDir, 'd1-prueba.png'), 'binary');
  const store = new WorkspaceStore({ dataFile, backupDir, documentDir });
  await store.initialize();
  await assert.rejects(store.reset('RESETEAR'), /exactamente/i);
  assert.equal((await store.load()).clients.length, 1);
  const result = await store.reset(RESET_CONFIRMATION);
  assert.equal(result.user.name, 'Onelia');
  for (const key of ['clients', 'projects', 'tasks', 'documents', 'budgetLines', 'quotes', 'quoteVersions', 'quoteLines', 'notificationStates']) assert.deepEqual(result[key], []);
  assert.deepEqual(result.quoteSequences, {});
  assert.equal(result.businessProfile.tradeName, 'Hortelano Digital');
  assert.deepEqual(await readdir(documentDir), []);
  assert.deepEqual(await readdir(backupDir), []);
  const persisted = JSON.parse(await readFile(dataFile, 'utf8'));
  assert.equal(persisted.demo, false);
  assert.equal(persisted.user.email, 'onelia@example.test');
});

test('la relación cliente-proyecto se valida en tareas y en el helper compartido', () => {
  const workspace = emptyWorkspace();
  const clientA = { id: 'cli_a', ...baseClient(), name: 'Cliente A' };
  const clientB = { id: 'cli_b', ...baseClient(), name: 'Cliente B' };
  const projectP = { id: 'pro_p', clientId: clientA.id, name: 'Proyecto P', status: 'Planificado', budgetCents: 0 };
  workspace.clients.push(clientA, clientB);
  workspace.projects.push(projectP);

  // Relaciones válidas en el helper compartido.
  assert.deepEqual(assertClientProjectRelation(workspace, null, null), { client: null, project: null });
  assert.deepEqual(assertClientProjectRelation(workspace, '', ''), { client: null, project: null });
  assert.deepEqual(assertClientProjectRelation(workspace, clientA.id, null), { client: clientA, project: null });
  assert.deepEqual(assertClientProjectRelation(workspace, clientA.id, projectP.id), { client: clientA, project: projectP });

  // Tareas válidas: independiente, solo cliente y cliente+proyecto coincidentes.
  const independentTask = taskValuesFromBody({ title: 'Tarea independiente', clientId: null, projectId: null }, workspace);
  assert.equal(independentTask.clientId, null);
  assert.equal(independentTask.projectId, null);

  const clientOnlyTask = taskValuesFromBody({ title: 'Llamar a cliente A', clientId: clientA.id, projectId: null }, workspace);
  assert.equal(clientOnlyTask.clientId, clientA.id);
  assert.equal(clientOnlyTask.projectId, null);

  const linkedTask = taskValuesFromBody({ title: 'Revisar entrega', clientId: clientA.id, projectId: projectP.id }, workspace);
  assert.equal(linkedTask.clientId, clientA.id);
  assert.equal(linkedTask.projectId, projectP.id);

  // Relaciones cruzadas o incompletas deben devolver HTTP 400.
  assert.throws(
    () => assertClientProjectRelation(workspace, clientB.id, projectP.id),
    (error) => error.statusCode === 400 && /no pertenece al cliente/i.test(error.message)
  );
  assert.throws(
    () => taskValuesFromBody({ title: 'Cruzada', clientId: clientB.id, projectId: projectP.id }, workspace),
    (error) => error.statusCode === 400 && /no pertenece al cliente/i.test(error.message)
  );
  assert.throws(
    () => taskValuesFromBody({ title: 'Sin cliente', clientId: null, projectId: projectP.id }, workspace),
    (error) => error.statusCode === 400 && /cliente/i.test(error.message)
  );
  assert.throws(
    () => taskValuesFromBody({ title: 'Cliente vacío', clientId: '   ', projectId: projectP.id }, workspace),
    (error) => error.statusCode === 400 && /cliente/i.test(error.message)
  );

  // Referencias inexistentes siguen respondiendo HTTP 404.
  assert.throws(
    () => assertClientProjectRelation(workspace, 'cli_missing', projectP.id),
    (error) => error.statusCode === 404
  );
  assert.throws(
    () => assertClientProjectRelation(workspace, clientA.id, 'pro_missing'),
    (error) => error.statusCode === 404
  );
  assert.throws(
    () => assertClientProjectRelation(workspace, 'cli_missing', null),
    (error) => error.statusCode === 404
  );
});

test('assertProjectClientChangeAllowed bloquea cambios con recursos vinculados y devuelve conteos', () => {
  const workspace = emptyWorkspace();
  const clientA = { id: 'cli_a', ...baseClient(), name: 'Cliente A' };
  const projectP = { id: 'pro_p', clientId: clientA.id, name: 'Proyecto P', status: 'Planificado', budgetCents: 0 };
  workspace.clients.push(clientA);
  workspace.projects.push(projectP);

  assert.deepEqual(assertProjectClientChangeAllowed(workspace, projectP.id), { tasks: 0, documents: 0, quotes: 0 });

  workspace.tasks.push({ id: 'tar_1', clientId: clientA.id, projectId: projectP.id, title: 'T1' });
  assert.throws(
    () => assertProjectClientChangeAllowed(workspace, projectP.id),
    (error) => error.statusCode === 409 && /1 tarea/i.test(error.message) && error.details.tasks === 1 && error.details.documents === 0 && error.details.quotes === 0
  );

  workspace.tasks = [];
  workspace.documents.push({ id: 'doc_1', clientId: clientA.id, projectId: projectP.id, name: 'd1.pdf' });
  assert.throws(
    () => assertProjectClientChangeAllowed(workspace, projectP.id),
    (error) => error.statusCode === 409 && /1 documento/i.test(error.message) && error.details.documents === 1
  );

  workspace.documents = [];
  workspace.quotes.push({ id: 'quo_1', number: 'PRE-2026-0001', clientId: clientA.id, projectId: projectP.id });
  assert.throws(
    () => assertProjectClientChangeAllowed(workspace, projectP.id),
    (error) => error.statusCode === 409 && /1 presupuesto/i.test(error.message) && error.details.quotes === 1
  );

  workspace.tasks.push(
    { id: 'tar_1', clientId: clientA.id, projectId: projectP.id, title: 'T1' },
    { id: 'tar_2', clientId: clientA.id, projectId: projectP.id, title: 'T2' }
  );
  workspace.documents.push({ id: 'doc_1', clientId: clientA.id, projectId: projectP.id, name: 'd1.pdf' });
  assert.throws(
    () => assertProjectClientChangeAllowed(workspace, projectP.id),
    (error) => (
      error.statusCode === 409
      && /2 tareas, 1 documento, 1 presupuesto/i.test(error.message)
      && error.details.tasks === 2
      && error.details.documents === 1
      && error.details.quotes === 1
    )
  );
});

test('inspectWorkspaceData detecta relaciones cliente-proyecto cruzadas en solo lectura', async () => {
  const base = emptyWorkspace();
  base.clients.push(
    { id: 'cli_a', ...baseClient(), name: 'Cliente A Actualizado' },
    { id: 'cli_b', ...baseClient(), name: 'Cliente B' }
  );
  base.projects.push({
    id: 'pro_p', clientId: 'cli_a', name: 'Proyecto P', service: 'Pack', status: 'Planificado', budgetCents: 9900
  });
  base.tasks.push(
    { id: 'tar_ind', clientId: null, projectId: null, title: 'Independiente' },
    { id: 'tar_cli', clientId: 'cli_a', projectId: null, title: 'Solo cliente' },
    { id: 'tar_ok', clientId: 'cli_a', projectId: 'pro_p', title: 'Coherente' }
  );
  base.documents.push({ id: 'doc_ok', clientId: 'cli_a', projectId: 'pro_p', name: 'ok.pdf' });
  base.quotes.push({
    id: 'quo_ok', number: 'PRE-2026-0001', clientId: 'cli_a', projectId: 'pro_p', currentVersion: 1, status: 'accepted'
  });
  base.quoteVersions.push({
    id: 'qver_1',
    quoteId: 'quo_ok',
    version: 1,
    status: 'accepted',
    clientSnapshot: { id: 'cli_a', name: 'Nombre Histórico Antiguo' },
    vatEnabled: false,
    vatRate: 21,
    withholdingEnabled: false,
    withholdingRate: 15,
    baseCents: 0,
    vatCents: 0,
    withholdingCents: 0,
    totalCents: 0
  });

  // Datos coherentes + snapshot histórico distinto no producen issues.
  assert.deepEqual(inspectWorkspaceData(base).issues, []);

  // Escenarios inválidos: tarea cruzada, tarea sin cliente con proyecto, doc cruzado, presupuesto cruzado y proyecto inexistente.
  const corrupted = structuredClone(base);
  corrupted.tasks.push(
    { id: 'tar_cross', clientId: 'cli_b', projectId: 'pro_p', title: 'Cruzada' },
    { id: 'tar_noclient', clientId: null, projectId: 'pro_p', title: 'Sin cliente' },
    { id: 'tar_missing_pro', clientId: 'cli_a', projectId: 'pro_404', title: 'Sin proyecto' }
  );
  corrupted.documents.push(
    { id: 'doc_cross', clientId: 'cli_b', projectId: 'pro_p', name: 'cross.pdf' },
    { id: 'doc_noclient', clientId: null, projectId: 'pro_p', name: 'noclient.pdf' }
  );
  corrupted.quotes.push(
    { id: 'quo_cross', number: 'PRE-2026-0002', clientId: 'cli_b', projectId: 'pro_p', currentVersion: 1, status: 'accepted' }
  );

  const report = inspectWorkspaceData(corrupted);
  assert.equal(report.issues.length, 6);
  assert.ok(report.issues.some((msg) => /Tarea tar_cross: cliente cli_b no coincide con el cliente cli_a/i.test(msg)));
  assert.ok(report.issues.some((msg) => /Tarea tar_noclient: vinculada al proyecto pro_p sin cliente/i.test(msg)));
  assert.ok(report.issues.some((msg) => /Tarea tar_missing_pro: proyecto inexistente pro_404/i.test(msg)));
  assert.equal(report.issues.filter((msg) => /tar_missing_pro/.test(msg)).length, 1);
  assert.ok(report.issues.some((msg) => /Documento doc_cross: cliente cli_b no coincide/i.test(msg)));
  assert.ok(report.issues.some((msg) => /Documento doc_noclient: vinculado al proyecto pro_p sin cliente/i.test(msg)));
  assert.ok(report.issues.some((msg) => /Presupuesto quo_cross: cliente cli_b no coincide/i.test(msg)));

  // Comprobar estrictamente solo lectura en disco.
  const root = await mkdtemp(join(tmpdir(), 'hortelano-checkdata-ro-'));
  const jsonFile = join(root, 'workspace.json');
  const rawContent = JSON.stringify(corrupted, null, 2);
  await writeFile(jsonFile, rawContent, 'utf8');
  const fileReport = await inspectWorkspaceFile(jsonFile);
  assert.equal(fileReport.issues.length, 6);
  assert.equal(await readFile(jsonFile, 'utf8'), rawContent);
});

test('validateUploadedDocumentFile valida firma binaria, extensión, MIME y límites de tamaño', () => {
  const pdf = Buffer.from('%PDF-1.4\n%fake-pdf\n');
  const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
  const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0x24, 0x00, 0x00, 0x00]), Buffer.from('WEBP'), Buffer.from('VP8 ')]);

  assert.equal(detectDocumentMimeFromBytes(pdf), 'application/pdf');
  assert.equal(detectDocumentMimeFromBytes(jpg), 'image/jpeg');
  assert.equal(detectDocumentMimeFromBytes(png), 'image/png');
  assert.equal(detectDocumentMimeFromBytes(webp), 'image/webp');
  assert.equal(detectDocumentMimeFromBytes(Buffer.from('<html></html>')), null);

  assert.equal(validateUploadedDocumentFile({ name: 'doc.pdf', type: 'application/pdf', size: pdf.length }, pdf).mime, 'application/pdf');
  assert.equal(validateUploadedDocumentFile({ name: 'foto.jpg', type: 'image/jpeg', size: jpg.length }, jpg).extension, '.jpg');
  assert.equal(validateUploadedDocumentFile({ name: 'foto.JPEG', type: 'image/jpeg', size: jpg.length }, jpg).extension, '.jpeg');
  assert.equal(validateUploadedDocumentFile({ name: 'captura.png', type: 'image/png', size: png.length }, png).mime, 'image/png');
  assert.equal(validateUploadedDocumentFile({ name: 'imagen.webp', type: 'image/webp', size: webp.length }, webp).mime, 'image/webp');

  // Archivo vacío -> 400.
  assert.throws(
    () => validateUploadedDocumentFile({ name: 'vacio.pdf', type: 'application/pdf', size: 0 }, Buffer.alloc(0)),
    (error) => error.statusCode === 400 && /vacío/i.test(error.message)
  );

  // Extensión incompatible -> 400.
  assert.throws(
    () => validateUploadedDocumentFile({ name: 'foto.jpg', type: 'image/png', size: png.length }, png),
    (error) => error.statusCode === 400 && /extensión/i.test(error.message)
  );
  assert.throws(
    () => validateUploadedDocumentFile({ name: 'sin-extension', type: 'application/pdf', size: pdf.length }, pdf),
    (error) => error.statusCode === 400 && /extensión/i.test(error.message)
  );

  // MIME falsificado / firma binaria no coincidente -> 400.
  assert.throws(
    () => validateUploadedDocumentFile({ name: 'mal.pdf', type: 'application/pdf', size: 20 }, Buffer.from('<html><script>alert(1)</script></html>')),
    (error) => error.statusCode === 400 && /contenido/i.test(error.message)
  );
  assert.throws(
    () => validateUploadedDocumentFile({ name: 'falso.png', type: 'image/png', size: pdf.length }, pdf),
    (error) => error.statusCode === 400 && /contenido/i.test(error.message)
  );

  // Supera el límite -> 413.
  assert.throws(
    () => validateUploadedDocumentFile({ name: 'grande.pdf', type: 'application/pdf', size: 1024 }, pdf, { maxBytes: 10 }),
    (error) => error.statusCode === 413
  );
});

test('findLocalDocumentFile y formatContentDisposition resuelven archivos de forma segura sin usar document.name', async () => {
  const root = await mkdtemp(join(tmpdir(), 'hortelano-doc-lookup-'));
  const docDir = join(root, 'documents');
  await mkdir(docDir, { recursive: true });

  await writeFile(join(docDir, 'factura.pdf'), 'no-asociado');
  await writeFile(join(docDir, 'doc_legacy-contrato.pdf'), 'legacy-bytes');
  await writeFile(join(docDir, 'doc_2-factura.pdf'), 'doc2-bytes');
  await writeFile(join(docDir, 'doc_amb-a.pdf'), 'amb-a');
  await writeFile(join(docDir, 'doc_amb-b.pdf'), 'amb-b');

  // Registro antiguo sin localFilename pero identificable por su ID único.
  const legacyPath = await findLocalDocumentFile(docDir, { id: 'doc_legacy', name: 'contrato.pdf' });
  assert.equal(legacyPath, join(docDir, 'doc_legacy-contrato.pdf'));

  // Dos documentos con el mismo nombre original: si falta el archivo del primero, NO debe devolver el del segundo ni factura.pdf.
  const missingDoc1 = await findLocalDocumentFile(docDir, { id: 'doc_1', name: 'factura.pdf' });
  assert.equal(missingDoc1, null);

  // El segundo documento sí resuelve por localFilename.
  const foundDoc2 = await findLocalDocumentFile(docDir, { id: 'doc_2', name: 'factura.pdf', localFilename: 'doc_2-factura.pdf' });
  assert.equal(foundDoc2, join(docDir, 'doc_2-factura.pdf'));

  // Coincidencia ambigua por prefijo -> error controlado 409.
  await assert.rejects(
    findLocalDocumentFile(docDir, { id: 'doc_amb', name: 'amb.pdf' }),
    (error) => error.statusCode === 409
  );

  // Intento de path traversal en localFilename -> error controlado 400.
  await assert.rejects(
    findLocalDocumentFile(docDir, { id: 'doc_trav', name: 'evil.pdf', localFilename: '../../etc/passwd' }),
    (error) => error.statusCode === 400
  );

  // Content-Disposition seguro con caracteres especiales.
  const disposition = formatContentDisposition("factura (abril)'26\r\n.pdf", false);
  assert.match(disposition, /^inline; filename="factura-abril-26-.pdf"; filename\*=UTF-8''/);
  assert.ok(!/[\r\n]/.test(disposition));
});

test('deleteDocumentSafely protege el archivo y el workspace ante fallos de guardado o de borrado físico', async () => {
  const root = await mkdtemp(join(tmpdir(), 'hortelano-doc-delete-'));
  const dataFile = join(root, 'data', 'workspace.json');
  const backupDir = join(root, 'data', 'backups');
  const docDir = join(root, 'storage', 'documents');
  await mkdir(backupDir, { recursive: true });
  await mkdir(docDir, { recursive: true });

  const ws = emptyWorkspace();
  ws.clients.push({ id: 'cli_1', ...baseClient(), createdAt: new Date().toISOString() });
  ws.documents.push(
    { id: 'doc_1', clientId: 'cli_1', projectId: null, name: 'factura.pdf', localFilename: 'doc_1-factura.pdf', createdAt: new Date().toISOString() },
    { id: 'doc_2', clientId: 'cli_1', projectId: null, name: 'factura.pdf', localFilename: 'doc_2-factura.pdf', createdAt: new Date().toISOString() }
  );
  await writeFile(dataFile, JSON.stringify(ws, null, 2));
  await writeFile(join(docDir, 'doc_1-factura.pdf'), 'contenido-1');
  await writeFile(join(docDir, 'doc_2-factura.pdf'), 'contenido-2');

  const store = new WorkspaceStore({ dataFile, backupDir, documentDir: docDir });
  await store.initialize();

  // 1. Fallo simulado al guardar el workspace -> el archivo físico doc_1-factura.pdf se restaura y nada se pierde.
  await assert.rejects(
    deleteDocumentSafely(store, 'doc_1', {
      beforeSave() {
        const error = new Error('Disco lleno simulado');
        error.statusCode = 500;
        throw error;
      }
    }),
    /Disco lleno simulado/i
  );
  assert.equal(await readFile(join(docDir, 'doc_1-factura.pdf'), 'utf8'), 'contenido-1');
  assert.equal((await store.load()).documents.length, 2);

  // 2. Fallo simulado al borrar físicamente el archivo (EACCES) -> se revierten archivo y workspace.
  await assert.rejects(
    deleteDocumentSafely(store, 'doc_1', {
      unlinkFile() {
        const error = new Error('EACCES: permission denied');
        error.code = 'EACCES';
        throw error;
      }
    }),
    /EACCES/i
  );
  assert.equal(await readFile(join(docDir, 'doc_1-factura.pdf'), 'utf8'), 'contenido-1');
  assert.equal((await store.load()).documents.length, 2);

  // 3. Eliminación correcta de doc_1 -> borra solo doc_1 y deja doc_2 intacto.
  const deleted = await deleteDocumentSafely(store, 'doc_1');
  assert.equal(deleted.document.id, 'doc_1');
  assert.deepEqual(await readdir(docDir), ['doc_2-factura.pdf']);
  assert.deepEqual((await store.load()).documents.map((d) => d.id), ['doc_2']);
});

test('recoverStagedDocumentDeletions resuelve escenarios de interrupción A y B sin borrar archivos ambiguos', async () => {
  const root = await mkdtemp(join(tmpdir(), 'hortelano-doc-recover-'));
  const dataFile = join(root, 'data', 'workspace.json');
  const backupDir = join(root, 'data', 'backups');
  const docDir = join(root, 'storage', 'documents');
  const stagingDir = join(root, 'storage', '.delete-staging');
  await mkdir(backupDir, { recursive: true });
  await mkdir(docDir, { recursive: true });
  await mkdir(stagingDir, { recursive: true });

  const ws = emptyWorkspace();
  ws.clients.push({ id: 'cli_1', ...baseClient(), createdAt: new Date().toISOString() });
  ws.documents.push(
    { id: 'doc_a', clientId: 'cli_1', projectId: null, name: 'a.pdf', localFilename: 'doc_a-a.pdf', createdAt: new Date().toISOString() },
    { id: 'doc_keep', clientId: 'cli_1', projectId: null, name: 'keep.pdf', localFilename: 'doc_keep-keep.pdf', createdAt: new Date().toISOString() },
    { id: 'doc_conflict', clientId: 'cli_1', projectId: null, name: 'c.pdf', localFilename: 'doc_conflict-c.pdf', createdAt: new Date().toISOString() }
  );
  await writeFile(dataFile, JSON.stringify(ws, null, 2));
  await writeFile(join(docDir, 'doc_keep-keep.pdf'), 'keep-bytes');
  await writeFile(join(docDir, 'doc_conflict-c.pdf'), 'destino-actual');

  // Escenario A: doc_a aún está en workspace.json -> debe restaurarse.
  await writeFile(join(stagingDir, 'doc_a-op1.bin'), 'bytes-a');
  await writeFile(join(stagingDir, 'doc_a-op1.meta.json'), JSON.stringify({
    documentId: 'doc_a', originalFilename: 'doc_a-a.pdf', stagedFilename: 'doc_a-op1.bin'
  }));

  // Escenario B: doc_b ya NO está en workspace.json -> debe limpiarse de cuarentena.
  await writeFile(join(stagingDir, 'doc_b-op2.bin'), 'bytes-b');
  await writeFile(join(stagingDir, 'doc_b-op2.meta.json'), JSON.stringify({
    documentId: 'doc_b', originalFilename: 'doc_b-b.pdf', stagedFilename: 'doc_b-op2.bin'
  }));

  // Ambiguo 1: destino ya ocupado en storage/documents -> NO sobrescribir ni borrar.
  await writeFile(join(stagingDir, 'doc_conflict-op3.bin'), 'bytes-en-cuarentena');
  await writeFile(join(stagingDir, 'doc_conflict-op3.meta.json'), JSON.stringify({
    documentId: 'doc_conflict', originalFilename: 'doc_conflict-c.pdf', stagedFilename: 'doc_conflict-op3.bin'
  }));

  // Ambiguo 2: archivo sin manifiesto -> se conserva.
  await writeFile(join(stagingDir, 'desconocido.bin'), 'misterio');

  // Ambiguo 3: manifiesto corrupto -> se conserva.
  await writeFile(join(stagingDir, 'corrupto.meta.json'), '{no-es-json');

  const store = new WorkspaceStore({ dataFile, backupDir, documentDir: docDir });
  const report = await recoverStagedDocumentDeletions(store);

  assert.deepEqual(report.restored, [{ documentId: 'doc_a', file: 'doc_a-a.pdf' }]);
  assert.deepEqual(report.cleaned, ['doc_b-op2.bin']);
  assert.equal(report.skipped.length, 3);

  // Verificación de archivos en storage/documents y .delete-staging.
  assert.equal(await readFile(join(docDir, 'doc_a-a.pdf'), 'utf8'), 'bytes-a');
  assert.equal(await readFile(join(docDir, 'doc_keep-keep.pdf'), 'utf8'), 'keep-bytes');
  assert.equal(await readFile(join(docDir, 'doc_conflict-c.pdf'), 'utf8'), 'destino-actual');

  const remainingStaged = (await readdir(stagingDir)).sort();
  assert.deepEqual(remainingStaged, [
    'corrupto.meta.json',
    'desconocido.bin',
    'doc_conflict-op3.bin',
    'doc_conflict-op3.meta.json'
  ]);

  // Idempotencia: segunda ejecución no restaura ni borra nada nuevo.
  const secondReport = await recoverStagedDocumentDeletions(store);
  assert.deepEqual(secondReport.restored, []);
  assert.deepEqual(secondReport.cleaned, []);
  assert.equal(secondReport.skipped.length, 3);
});

test('store.initialize ejecuta la recuperación documental y limpia manifiestos sin archivo en cuarentena', async () => {
  const root = await mkdtemp(join(tmpdir(), 'hortelano-doc-init-recover-'));
  const dataFile = join(root, 'data', 'workspace.json');
  const backupDir = join(root, 'data', 'backups');
  const docDir = join(root, 'storage', 'documents');
  const stagingDir = join(root, 'storage', '.delete-staging');
  await mkdir(backupDir, { recursive: true });
  await mkdir(docDir, { recursive: true });
  await mkdir(stagingDir, { recursive: true });

  const ws = emptyWorkspace();
  ws.clients.push({ id: 'cli_1', ...baseClient(), createdAt: new Date().toISOString() });
  ws.documents.push(
    { id: 'doc_a', clientId: 'cli_1', projectId: null, name: 'a.pdf', localFilename: 'doc_a-a.pdf', createdAt: new Date().toISOString() },
    { id: 'doc_c', clientId: 'cli_1', projectId: null, name: 'c.pdf', localFilename: 'doc_c-c.pdf', createdAt: new Date().toISOString() }
  );
  await writeFile(dataFile, JSON.stringify(ws, null, 2));
  await writeFile(join(docDir, 'doc_c-c.pdf'), 'bytes-c-intacto');

  // Escenario A: archivo en cuarentena con registro vigente.
  await writeFile(join(stagingDir, 'doc_a-op1.bin'), 'bytes-a-init');
  await writeFile(join(stagingDir, 'doc_a-op1.meta.json'), JSON.stringify({
    documentId: 'doc_a', originalFilename: 'doc_a-a.pdf', stagedFilename: 'doc_a-op1.bin'
  }));

  // Escenario B: archivo en cuarentena con registro ya eliminado.
  await writeFile(join(stagingDir, 'doc_b-op2.bin'), 'bytes-b-init');
  await writeFile(join(stagingDir, 'doc_b-op2.meta.json'), JSON.stringify({
    documentId: 'doc_b', originalFilename: 'doc_b-b.pdf', stagedFilename: 'doc_b-op2.bin'
  }));

  // Interrupción entre creación del manifiesto y traslado del archivo: solo existe .meta.json.
  await writeFile(join(stagingDir, 'doc_c-op3.meta.json'), JSON.stringify({
    documentId: 'doc_c', originalFilename: 'doc_c-c.pdf', stagedFilename: 'doc_c-op3.bin'
  }));

  const store = new WorkspaceStore({ dataFile, backupDir, documentDir: docDir });
  await store.initialize();

  assert.equal(await readFile(join(docDir, 'doc_a-a.pdf'), 'utf8'), 'bytes-a-init');
  assert.equal(await readFile(join(docDir, 'doc_c-c.pdf'), 'utf8'), 'bytes-c-intacto');
  assert.deepEqual((await readdir(docDir)).sort(), ['doc_a-a.pdf', 'doc_c-c.pdf']);
  await assert.rejects(readdir(stagingDir), (error) => error.code === 'ENOENT');
});

test('openDocumentForm construye FormData antes de deshabilitar los controles con setSubmitting y omite campos retirados', async () => {
  const appSource = await readFile(new URL('../src/client/app.js', import.meta.url), 'utf8');
  const fnStart = appSource.indexOf('function openDocumentForm(');
  assert.ok(fnStart > -1);
  const fnBody = appSource.slice(fnStart, appSource.indexOf('async function removeDocument', fnStart));
  const formDataPos = fnBody.indexOf('new FormData(form)');
  const setSubmittingPos = fnBody.indexOf('setSubmitting(form, true)');
  assert.ok(formDataPos > -1 && setSubmittingPos > -1);
  assert.ok(formDataPos < setSubmittingPos, 'FormData debe crearse antes de llamar a setSubmitting(form, true)');
  assert.ok(!fnBody.includes('name="externalNumber"'), 'El formulario no debe mostrar Número externo.');
  assert.ok(!fnBody.includes('name="amount"'), 'El formulario no debe mostrar Importe.');
  assert.ok(fnBody.includes('preselectedProject'), 'Debe soportar preselección de proyecto.');
});
