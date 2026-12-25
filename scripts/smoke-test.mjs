import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import net from 'node:net';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { RESET_CONFIRMATION } from '../src/shared/constants.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

async function freePort() {
  return new Promise((resolvePort, reject) => {
    const listener = net.createServer();
    listener.once('error', reject);
    listener.listen(0, '127.0.0.1', () => {
      const { port } = listener.address();
      listener.close(() => resolvePort(port));
    });
  });
}

async function waitFor(url, child) {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`El servidor terminó con código ${child.exitCode}.`);
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {}
    await new Promise((resolveWait) => setTimeout(resolveWait, 100));
  }
  throw new Error('El servidor de prueba no respondió a tiempo.');
}

async function startServer(paths) {
  const port = await freePort();
  let output = '';
  const child = spawn(process.execPath, ['server.mjs'], {
    cwd: ROOT,
    env: {
      ...process.env,
      HOST: '127.0.0.1', PORT: String(port), DATA_FILE: paths.dataFile,
      BACKUP_DIR: paths.backupDir, DOCUMENT_DIR: paths.documentDir,
      MUNICIPALITIES_CACHE_FILE: paths.cacheFile, ALLOW_SMALL_MUNICIPALITY_DATA: '1'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  child.stdout.on('data', (chunk) => { output += chunk; });
  child.stderr.on('data', (chunk) => { output += chunk; });
  const base = `http://127.0.0.1:${port}`;
  await waitFor(`${base}/api/health`, child);
  return { child, base, getOutput: () => output };
}

async function stopServer(child) {
  if (child.exitCode !== null) return;
  child.kill('SIGTERM');
  await Promise.race([
    new Promise((resolveExit) => child.once('exit', resolveExit)),
    new Promise((resolveExit) => setTimeout(() => { child.kill('SIGKILL'); resolveExit(); }, 2_000))
  ]);
}

async function request(base, path, options = {}, expected = 200) {
  const response = await fetch(`${base}${path}`, options);
  const type = response.headers.get('content-type') || '';
  const data = type.includes('application/json') ? await response.json() : await response.text();
  assert.equal(response.status, expected, `${options.method || 'GET'} ${path}: ${response.status} ${JSON.stringify(data)}`);
  return { response, data };
}

const root = await mkdtemp(join(tmpdir(), 'hortelano-api-'));
const paths = {
  dataFile: join(root, 'data', 'workspace.json'),
  backupDir: join(root, 'data', 'backups'),
  documentDir: join(root, 'storage', 'documents'),
  cacheFile: join(root, 'data', 'reference', 'municipalities.json')
};
await mkdir(resolve(paths.cacheFile, '..'), { recursive: true });
await writeFile(paths.cacheFile, JSON.stringify({
  metadata: { recordCount: 3, referenceDate: '2026-01-01', synchronizedAt: '2026-09-04T00:00:00.000Z' },
  municipalities: [
    { id: '21007', controlDigit: '6', name: 'Aracena', provinceCode: '21', province: 'Huelva' },
    { id: '21004', controlDigit: '7', name: 'Almonaster la Real', provinceCode: '21', province: 'Huelva' },
    { id: '03014', controlDigit: '9', name: 'Alicante/Alacant', provinceCode: '03', province: 'Alicante/Alacant' }
  ]
}));

let running = await startServer(paths);
try {
  const health = (await request(running.base, '/api/health')).data;
  assert.equal(health.ok, true);
  const initial = (await request(running.base, '/api/workspace')).data;
  for (const key of ['clients', 'projects', 'tasks', 'documents', 'budgetLines', 'quotes', 'quoteVersions', 'quoteLines', 'notificationStates']) assert.deepEqual(initial[key], []);
  assert.equal(initial.demo, false);

  const initialBusinessProfile = (await request(running.base, '/api/business-profile')).data.businessProfile;
  assert.deepEqual(initialBusinessProfile, {
    tradeName: 'Hortelano Digital',
    legalName: '',
    taxId: '',
    address: '',
    postalCode: '',
    localityId: '',
    localityName: 'Almonaster la Real',
    province: '',
    email: '',
    phone: '',
    iban: ''
  });

  const patchedBusinessProfile = (await request(running.base, '/api/business-profile', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      legalName: 'Hortelano QA',
      taxId: 'QA-123456',
      email: 'qa@example.test',
      phone: '600000000',
      ignoredField: 'no debe guardarse'
    })
  })).data.businessProfile;

  assert.equal(patchedBusinessProfile.tradeName, 'Hortelano Digital');
  assert.equal(patchedBusinessProfile.legalName, 'Hortelano QA');
  assert.equal(patchedBusinessProfile.taxId, 'QA-123456');
  assert.equal(patchedBusinessProfile.email, 'qa@example.test');
  assert.equal(patchedBusinessProfile.phone, '600000000');
  assert.equal(Object.hasOwn(patchedBusinessProfile, 'ignoredField'), false);

  const persistedBusinessProfile = (await request(running.base, '/api/business-profile')).data.businessProfile;
  assert.deepEqual(persistedBusinessProfile, patchedBusinessProfile);

  const page = await request(running.base, '/inicio');
  assert.match(page.data, /IOD CORE/);
  assert.match((await request(running.base, '/resumen')).data, /client\/app\.js/);
  for (const asset of ['/client/app.js', '/client/chart.js', '/shared/catalog.js', '/styles.css', '/assets/iod-logo-white.png', '/assets/iod-logo.png', '/assets/iod-mng-black.png']) {
    assert.equal((await request(running.base, asset)).response.status, 200);
  }

  const catalog = (await request(running.base, '/api/catalog')).data;
  assert.ok(catalog.items.length > 30);
  assert.equal(catalog.items.find((item) => item.id === 'pack-whatsapp-listo').basePriceCents, 9900);
  const municipality = (await request(running.base, '/api/municipalities?q=aracena')).data.results[0];
  assert.deepEqual({ id: municipality.id, province: municipality.province }, { id: '21007', province: 'Huelva' });

  await request(running.base, '/api/clients', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
      name: 'Inválido', type: 'Yoga', status: 'Activo', localityId: null, localityName: null, provinceCode: null, province: null
    })
  }, 400);

  const clientPayload = {
    name: 'Casa Sierra', type: 'Turismo', contact: 'Ana', email: 'ana@example.test', phone: '600000000', status: 'Activo',
    nextAction: 'Llamar', nextActionDate: '2026-09-09', localityId: '21007', localityName: 'Aracena', provinceCode: '21', province: 'Huelva'
  };
  const c1 = (await request(running.base, '/api/clients', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(clientPayload) }, 201)).data.client;
  const c2 = (await request(running.base, '/api/clients', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...clientPayload, name: 'Bar Plaza', type: 'Hostelería', nextAction: '', nextActionDate: '', localityId: '21004', localityName: 'Almonaster la Real' }) }, 201)).data.client;
  assert.equal(c1.localityId, '21007');
  assert.equal(c2.type, 'Hostelería');

  const quoteCreated = (await request(running.base, '/api/quotes', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      clientId: c1.id,
      lines: [
        {
          catalogItemId: 'pack-whatsapp-listo',
          quantity: 1,
          agreedUnitPriceCents: 9900
        },
        {
          lineType: 'otro',
          name: 'Acompañamiento QA',
          description: 'Servicio personalizado de prueba',
          quantity: 2,
          agreedUnitPriceCents: 5000
        }
      ],
      vatEnabled: true,
      vatRate: 21,
      withholdingEnabled: true,
      withholdingRate: 15,
      validUntil: '2026-10-08',
      notes: 'Presupuesto temporal de QA',
      paymentTerms: 'Pago según condiciones acordadas',
      paymentMethod: 'Transferencia bancaria'
    })
  }, 201)).data;

  assert.equal(quoteCreated.quote.number, 'PRE-2026-0001');
  assert.equal(quoteCreated.quote.clientId, c1.id);
  assert.equal(quoteCreated.quote.currentVersion, 1);
  assert.equal(quoteCreated.quote.status, 'draft');

  assert.equal(quoteCreated.quoteVersion.version, 1);
  assert.equal(quoteCreated.quoteVersion.status, 'draft');
  assert.equal(quoteCreated.quoteVersion.baseCents, 19900);
  assert.equal(quoteCreated.quoteVersion.vatCents, 4179);
  assert.equal(quoteCreated.quoteVersion.withholdingCents, 2985);
  assert.equal(quoteCreated.quoteVersion.totalCents, 21094);

  assert.equal(quoteCreated.quoteVersion.clientSnapshot.id, c1.id);
  assert.equal(quoteCreated.quoteVersion.clientSnapshot.name, 'Casa Sierra');
  assert.equal(quoteCreated.quoteVersion.issuerSnapshot.tradeName, 'Hortelano Digital');
  assert.equal(quoteCreated.quoteVersion.issuerSnapshot.legalName, 'Hortelano QA');

  assert.equal(quoteCreated.quoteLines.length, 2);
  assert.equal(quoteCreated.quoteLines[0].catalogItemId, 'pack-whatsapp-listo');
  assert.equal(quoteCreated.quoteLines[0].lineTotalCents, 9900);
  assert.equal(quoteCreated.quoteLines[1].name, 'Acompañamiento QA');
  assert.equal(quoteCreated.quoteLines[1].quantity, 2);
  assert.equal(quoteCreated.quoteLines[1].lineTotalCents, 10000);

  const quotesListed = (await request(running.base, '/api/quotes')).data.quotes;
  assert.equal(quotesListed.length, 1);
  assert.equal(quotesListed[0].quote.id, quoteCreated.quote.id);
  assert.equal(quotesListed[0].quoteVersion.id, quoteCreated.quoteVersion.id);
  assert.deepEqual(
    quotesListed[0].quoteLines.map((line) => line.id),
    quoteCreated.quoteLines.map((line) => line.id)
  );

  const quotePatched = (await request(running.base, '/api/quotes', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      id: quoteCreated.quote.id,
      lines: [
        {
          lineType: 'otro',
          name: 'Servicio PATCH QA',
          quantity: 2,
          agreedUnitPriceCents: 12000
        }
      ],
      vatEnabled: true,
      vatRate: 21,
      withholdingEnabled: true,
      withholdingRate: 15,
      validUntil: '2026-11-30',
      notes: 'Borrador editado correctamente'
    })
  })).data;

  assert.equal(quotePatched.quote.id, quoteCreated.quote.id);
  assert.equal(quotePatched.quote.number, 'PRE-2026-0001');
  assert.equal(quotePatched.quote.currentVersion, 1);
  assert.equal(quotePatched.quote.status, 'draft');

  assert.equal(quotePatched.quoteVersion.id, quoteCreated.quoteVersion.id);
  assert.equal(quotePatched.quoteVersion.version, 1);
  assert.equal(quotePatched.quoteVersion.status, 'draft');
  assert.equal(quotePatched.quoteVersion.validUntil, '2026-11-30');
  assert.equal(quotePatched.quoteVersion.notes, 'Borrador editado correctamente');
  assert.equal(quotePatched.quoteVersion.baseCents, 24000);
  assert.equal(quotePatched.quoteVersion.vatCents, 5040);
  assert.equal(quotePatched.quoteVersion.withholdingCents, 3600);
  assert.equal(quotePatched.quoteVersion.totalCents, 25440);

  assert.equal(quotePatched.quoteLines.length, 1);
  assert.equal(quotePatched.quoteLines[0].name, 'Servicio PATCH QA');
  assert.equal(quotePatched.quoteLines[0].quantity, 2);
  assert.equal(quotePatched.quoteLines[0].agreedUnitPriceCents, 12000);
  assert.equal(quotePatched.quoteLines[0].lineTotalCents, 24000);

  const quoteAfterPatch = (await request(running.base, '/api/quotes')).data.quotes[0];
  assert.equal(quoteAfterPatch.quote.currentVersion, 1);
  assert.equal(quoteAfterPatch.quoteVersion.totalCents, 25440);
  assert.equal(quoteAfterPatch.quoteLines.length, 1);

  await request(running.base, '/api/clients', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      id: c1.id,
      name: 'Casa Sierra FINAL QA'
    })
  });

  await request(running.base, '/api/business-profile', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      legalName: 'Hortelano Emisor FINAL QA',
      taxId: 'QA-EMISOR'
    })
  });

  const quoteIssued = (await request(
    running.base,
    `/api/quotes/${encodeURIComponent(quoteCreated.quote.id)}/issue`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        issueDate: '2026-09-08',
        validUntil: '2026-10-08'
      })
    }
  )).data;

  assert.equal(quoteIssued.quote.id, quoteCreated.quote.id);
  assert.equal(quoteIssued.quote.number, 'PRE-2026-0001');
  assert.equal(quoteIssued.quote.currentVersion, 1);
  assert.equal(quoteIssued.quote.status, 'issued');

  assert.equal(quoteIssued.quoteVersion.id, quoteCreated.quoteVersion.id);
  assert.equal(quoteIssued.quoteVersion.version, 1);
  assert.equal(quoteIssued.quoteVersion.status, 'issued');
  assert.equal(quoteIssued.quoteVersion.issueDate, '2026-09-08');
  assert.equal(quoteIssued.quoteVersion.validUntil, '2026-10-08');
  assert.ok(quoteIssued.quoteVersion.emittedAt);

  assert.equal(
    quoteIssued.quoteVersion.clientSnapshot.name,
    'Casa Sierra FINAL QA'
  );
  assert.equal(
    quoteIssued.quoteVersion.issuerSnapshot.legalName,
    'Hortelano Emisor FINAL QA'
  );
  assert.equal(
    quoteIssued.quoteVersion.issuerSnapshot.taxId,
    'QA-EMISOR'
  );

  const immutableAttempt = await request(
    running.base,
    '/api/quotes',
    {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        id: quoteCreated.quote.id,
        notes: 'No debe guardarse'
      })
    },
    409
  );

  assert.match(
    immutableAttempt.data.error,
    /issued.*no puede modificarse/i
  );

  const quoteAfterIssue = (await request(running.base, '/api/quotes')).data.quotes[0];
  assert.equal(quoteAfterIssue.quote.status, 'issued');
  assert.equal(quoteAfterIssue.quoteVersion.status, 'issued');
  assert.equal(quoteAfterIssue.quoteVersion.notes, 'Borrador editado correctamente');

  // --- CICLO DE ESTADOS (FASE A2.5) ---
  // 1. issued -> sent
  const quoteSent = (await request(
    running.base,
    `/api/quotes/${encodeURIComponent(quoteCreated.quote.id)}/send`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({})
    }
  )).data;

  assert.equal(quoteSent.quote.id, quoteCreated.quote.id);
  assert.equal(quoteSent.quote.status, 'sent');
  assert.equal(quoteSent.quote.currentVersion, 1);
  assert.equal(quoteSent.quote.acceptedVersion, null);
  assert.equal(quoteSent.quote.projectId, null);

  assert.equal(quoteSent.quoteVersion.status, 'sent');
  assert.equal(quoteSent.quoteVersion.version, 1);
  assert.equal(quoteSent.quoteVersion.emittedAt, quoteIssued.quoteVersion.emittedAt);
  assert.equal(quoteSent.quoteVersion.totalCents, quoteIssued.quoteVersion.totalCents);
  assert.equal(quoteSent.quoteVersion.baseCents, quoteIssued.quoteVersion.baseCents);
  assert.equal(quoteSent.quoteVersion.vatCents, quoteIssued.quoteVersion.vatCents);
  assert.equal(quoteSent.quoteVersion.withholdingCents, quoteIssued.quoteVersion.withholdingCents);
  assert.deepEqual(quoteSent.quoteVersion.issuerSnapshot, quoteIssued.quoteVersion.issuerSnapshot);
  assert.deepEqual(quoteSent.quoteVersion.clientSnapshot, quoteIssued.quoteVersion.clientSnapshot);
  assert.equal(quoteSent.quoteLines.length, 1);
  assert.equal(quoteSent.quoteLines[0].lineTotalCents, 24000);

  // Reejecutar send sobre sent debe dar 409
  await request(
    running.base,
    `/api/quotes/${encodeURIComponent(quoteCreated.quote.id)}/send`,
    { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({}) },
    409
  );

  // Intentar issue sobre sent debe dar 409
  await request(
    running.base,
    `/api/quotes/${encodeURIComponent(quoteCreated.quote.id)}/issue`,
    { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({}) },
    409
  );

  // Intentar editar sent vía PATCH debe dar 409
  const editSentAttempt = await request(
    running.base,
    '/api/quotes',
    {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: quoteCreated.quote.id, notes: 'Edición prohibida en sent' })
    },
    409
  );
  assert.match(editSentAttempt.data.error, /sent.*no puede modificarse/i);

  // 2. Creación de un 2.º presupuesto para probar la rama de rechazo (draft -> issued -> sent -> rejected)
  const quote2 = (await request(running.base, '/api/quotes', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      clientId: c2.id,
      lines: [{ catalogItemId: 'pack-que-te-encuentren', quantity: 1, agreedUnitPriceCents: 19900 }]
    })
  }, 201)).data;

  assert.equal(quote2.quote.number, 'PRE-2026-0002');
  assert.equal(quote2.quote.status, 'draft');

  // Saltos inválidos desde draft deben dar 409
  await request(running.base, `/api/quotes/${encodeURIComponent(quote2.quote.id)}/send`, { method: 'POST' }, 409);
  await request(running.base, `/api/quotes/${encodeURIComponent(quote2.quote.id)}/accept`, { method: 'POST' }, 409);
  await request(running.base, `/api/quotes/${encodeURIComponent(quote2.quote.id)}/reject`, { method: 'POST' }, 409);

  // Emitir quote2 (draft -> issued)
  await request(running.base, `/api/quotes/${encodeURIComponent(quote2.quote.id)}/issue`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ issueDate: '2026-09-08' })
  });

  // Saltos inválidos desde issued (no se puede pasar a accepted ni rejected directamente)
  await request(running.base, `/api/quotes/${encodeURIComponent(quote2.quote.id)}/accept`, { method: 'POST' }, 409);
  await request(running.base, `/api/quotes/${encodeURIComponent(quote2.quote.id)}/reject`, { method: 'POST' }, 409);

  // Pasar quote2 a sent (issued -> sent)
  await request(running.base, `/api/quotes/${encodeURIComponent(quote2.quote.id)}/send`, { method: 'POST' });

  // Rechazar quote2 (sent -> rejected)
  const quote2Rejected = (await request(
    running.base,
    `/api/quotes/${encodeURIComponent(quote2.quote.id)}/reject`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({})
    }
  )).data;

  assert.equal(quote2Rejected.quote.status, 'rejected');
  assert.equal(quote2Rejected.quoteVersion.status, 'rejected');
  assert.equal(quote2Rejected.quote.acceptedVersion, null);
  assert.equal(quote2Rejected.quote.projectId, null);
  assert.equal(quote2Rejected.quote.currentVersion, 1);
  assert.equal(quote2Rejected.quoteVersion.totalCents, 19900);

  // Transiciones inválidas sobre rejected
  await request(running.base, `/api/quotes/${encodeURIComponent(quote2.quote.id)}/reject`, { method: 'POST' }, 409);
  await request(running.base, `/api/quotes/${encodeURIComponent(quote2.quote.id)}/accept`, { method: 'POST' }, 409);
  await request(running.base, `/api/quotes/${encodeURIComponent(quote2.quote.id)}/send`, { method: 'POST' }, 409);
  await request(running.base, '/api/quotes', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id: quote2.quote.id, notes: 'Edición prohibida en rejected' })
  }, 409);

  // 3. Aceptar quote1 (sent -> accepted)
  const quoteAccepted = (await request(
    running.base,
    `/api/quotes/${encodeURIComponent(quoteCreated.quote.id)}/accept`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({})
    }
  )).data;

  assert.equal(quoteAccepted.quote.status, 'accepted');
  assert.equal(quoteAccepted.quoteVersion.status, 'accepted');
  assert.equal(quoteAccepted.quote.acceptedVersion, 1);
  assert.equal(quoteAccepted.quote.projectId, null);
  assert.equal(quoteAccepted.quote.currentVersion, 1);
  assert.equal(quoteAccepted.quoteVersion.totalCents, 25440);

  // Transiciones inválidas sobre accepted
  await request(running.base, `/api/quotes/${encodeURIComponent(quoteCreated.quote.id)}/accept`, { method: 'POST' }, 409);
  await request(running.base, `/api/quotes/${encodeURIComponent(quoteCreated.quote.id)}/reject`, { method: 'POST' }, 409);
  await request(running.base, `/api/quotes/${encodeURIComponent(quoteCreated.quote.id)}/send`, { method: 'POST' }, 409);
  await request(running.base, '/api/quotes', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id: quoteCreated.quote.id, notes: 'Edición prohibida en accepted' })
  }, 409);

  // 4. Verificación de persistencia íntegra vía GET /api/quotes
  const allQuotesAfterTransitions = (await request(running.base, '/api/quotes')).data.quotes;
  assert.equal(allQuotesAfterTransitions.length, 2);

  const persistedQuote1 = allQuotesAfterTransitions.find((entry) => entry.quote.id === quoteCreated.quote.id);
  assert.equal(persistedQuote1.quote.status, 'accepted');
  assert.equal(persistedQuote1.quote.acceptedVersion, 1);
  assert.equal(persistedQuote1.quote.projectId, null);
  assert.equal(persistedQuote1.quoteVersion.status, 'accepted');
  assert.equal(persistedQuote1.quoteVersion.totalCents, 25440);
  assert.equal(persistedQuote1.quoteLines.length, 1);

  const persistedQuote2 = allQuotesAfterTransitions.find((entry) => entry.quote.id === quote2.quote.id);
  assert.equal(persistedQuote2.quote.status, 'rejected');
  assert.equal(persistedQuote2.quote.acceptedVersion, null);
  assert.equal(persistedQuote2.quote.projectId, null);
  assert.equal(persistedQuote2.quoteVersion.status, 'rejected');
  assert.equal(persistedQuote2.quoteVersion.totalCents, 19900);
  assert.equal(persistedQuote2.quoteLines.length, 1);

  // --- VERSIONADO DE PRESUPUESTOS (FASE A2.6) ---
  // Intentar revisar presupuesto aceptado debe dar 409
  await request(
    running.base,
    `/api/quotes/${encodeURIComponent(quoteCreated.quote.id)}/revise`,
    { method: 'POST' },
    409
  );

  // Copia profunda de quote2 (v1 rechazada)
  const v1RejectedCopy = JSON.parse(JSON.stringify(persistedQuote2));

  // Actualizamos cliente c2 y perfil emisor
  await request(running.base, '/api/clients', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      id: c2.id,
      name: 'Bar Plaza Renovado QA',
      address: 'Plaza del Pueblo 5'
    })
  });

  await request(running.base, '/api/business-profile', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      legalName: 'Hortelano Emisor V2 QA',
      iban: 'ES99887766554433221100'
    })
  });

  // POST /api/quotes/:id/revise sobre quote2 (rejected -> v2 draft)
  const quote2V2 = (await request(
    running.base,
    `/api/quotes/${encodeURIComponent(quote2.quote.id)}/revise`,
    { method: 'POST' }
  )).data;

  assert.equal(quote2V2.quote.id, quote2.quote.id);
  assert.equal(quote2V2.quote.number, 'PRE-2026-0002');
  assert.equal(quote2V2.quote.currentVersion, 2);
  assert.equal(quote2V2.quote.status, 'draft');
  assert.equal(quote2V2.quote.acceptedVersion, null);
  assert.equal(quote2V2.quote.projectId, null);

  assert.equal(quote2V2.quoteVersion.version, 2);
  assert.equal(quote2V2.quoteVersion.status, 'draft');
  assert.equal(quote2V2.quoteVersion.issueDate, null);
  assert.equal(quote2V2.quoteVersion.validUntil, null);
  assert.equal(quote2V2.quoteVersion.emittedAt, null);
  assert.equal(quote2V2.quoteVersion.clientSnapshot.name, 'Bar Plaza Renovado QA');
  assert.equal(quote2V2.quoteVersion.clientSnapshot.address, 'Plaza del Pueblo 5');
  assert.equal(quote2V2.quoteVersion.issuerSnapshot.legalName, 'Hortelano Emisor V2 QA');
  assert.equal(quote2V2.quoteVersion.ibanSnapshot, 'ES99887766554433221100');
  assert.equal(quote2V2.quoteVersion.totalCents, 19900);
  assert.equal(quote2V2.quoteLines.length, 1);
  assert.notEqual(quote2V2.quoteLines[0].id, v1RejectedCopy.quoteLines[0].id);

  // Intentar revisar v2 estando en draft debe dar 409
  await request(
    running.base,
    `/api/quotes/${encodeURIComponent(quote2.quote.id)}/revise`,
    { method: 'POST' },
    409
  );

  // Comprobar historial con GET /api/quotes/:id
  const quote2History = (await request(
    running.base,
    `/api/quotes/${encodeURIComponent(quote2.quote.id)}`
  )).data;

  assert.equal(quote2History.quote.id, quote2.quote.id);
  assert.equal(quote2History.quote.currentVersion, 2);
  assert.equal(quote2History.versions.length, 2);
  assert.equal(quote2History.versions[0].quoteVersion.version, 1);
  assert.equal(quote2History.versions[0].quoteVersion.status, 'rejected');
  assert.equal(quote2History.versions[0].quoteVersion.clientSnapshot.name, 'Bar Plaza');
  assert.equal(quote2History.versions[0].quoteLines[0].id, v1RejectedCopy.quoteLines[0].id);
  assert.equal(quote2History.versions[1].quoteVersion.version, 2);
  assert.equal(quote2History.versions[1].quoteVersion.status, 'draft');

  // PATCH de v2
  const quote2Patched = (await request(
    running.base,
    '/api/quotes',
    {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        id: quote2.quote.id,
        lines: [
          {
            catalogItemId: 'pack-que-te-encuentren',
            quantity: 2,
            agreedUnitPriceCents: 18000
          }
        ],
        notes: 'Revisión con descuento por volumen'
      })
    }
  )).data;

  assert.equal(quote2Patched.quote.currentVersion, 2);
  assert.equal(quote2Patched.quoteVersion.totalCents, 36000);
  assert.equal(quote2Patched.quoteVersion.notes, 'Revisión con descuento por volumen');

  // Emitir, enviar y aceptar v2
  await request(
    running.base,
    `/api/quotes/${encodeURIComponent(quote2.quote.id)}/issue`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ issueDate: '2026-09-09' })
    }
  );

  await request(
    running.base,
    `/api/quotes/${encodeURIComponent(quote2.quote.id)}/send`,
    { method: 'POST' }
  );

  const quote2Accepted = (await request(
    running.base,
    `/api/quotes/${encodeURIComponent(quote2.quote.id)}/accept`,
    { method: 'POST' }
  )).data;

  assert.equal(quote2Accepted.quote.currentVersion, 2);
  assert.equal(quote2Accepted.quote.status, 'accepted');
  assert.equal(quote2Accepted.quote.acceptedVersion, 2);
  assert.equal(quote2Accepted.quote.projectId, null);

  // Intentar revisar ahora que v2 está en accepted debe dar 409
  await request(
    running.base,
    `/api/quotes/${encodeURIComponent(quote2.quote.id)}/revise`,
    { method: 'POST' },
    409
  );

  // Verificar que v1 sigue inmutable en el historial
  const quote2HistoryFinal = (await request(
    running.base,
    `/api/quotes/${encodeURIComponent(quote2.quote.id)}`
  )).data;

  assert.equal(quote2HistoryFinal.versions[0].quoteVersion.version, 1);
  assert.equal(quote2HistoryFinal.versions[0].quoteVersion.status, 'rejected');
  assert.equal(quote2HistoryFinal.versions[0].quoteVersion.totalCents, 19900);
  assert.equal(quote2HistoryFinal.versions[0].quoteVersion.clientSnapshot.name, 'Bar Plaza');
  assert.equal(quote2HistoryFinal.versions[1].quoteVersion.version, 2);
  assert.equal(quote2HistoryFinal.versions[1].quoteVersion.status, 'accepted');
  assert.equal(quote2HistoryFinal.versions[1].quoteVersion.totalCents, 36000);

  // Verificar que crear OTRO presupuesto no consume secuencias saltadas
  const quote3 = (await request(running.base, '/api/quotes', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      clientId: c1.id,
      lines: [{ catalogItemId: 'pack-whatsapp-listo', quantity: 1, agreedUnitPriceCents: 9900 }]
    })
  }, 201)).data;

  assert.equal(quote3.quote.number, 'PRE-2026-0003');

  // Probar la regla definitiva de revisión en quote3.
  await request(
    running.base,
    `/api/quotes/${encodeURIComponent(quote3.quote.id)}/issue`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ issueDate: '2026-09-09' })
    }
  );

  // issued -> revise permitido: nace v2 draft.
  const quote3V2 = (await request(
    running.base,
    `/api/quotes/${encodeURIComponent(quote3.quote.id)}/revise`,
    { method: 'POST' }
  )).data;

  assert.equal(quote3V2.quote.currentVersion, 2);
  assert.equal(quote3V2.quote.status, 'draft');

  // Emitir y enviar v2.
  await request(
    running.base,
    `/api/quotes/${encodeURIComponent(quote3.quote.id)}/issue`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({})
    }
  );

  await request(
    running.base,
    `/api/quotes/${encodeURIComponent(quote3.quote.id)}/send`,
    { method: 'POST' }
  );

  // sent -> revise está expresamente prohibido.
  await request(
    running.base,
    `/api/quotes/${encodeURIComponent(quote3.quote.id)}/revise`,
    { method: 'POST' },
    409
  );

  // El enviado debe resolverse primero: en este caso, rechazado.
  const quote3Rejected = (await request(
    running.base,
    `/api/quotes/${encodeURIComponent(quote3.quote.id)}/reject`,
    { method: 'POST' }
  )).data;

  assert.equal(quote3Rejected.quote.status, 'rejected');
  assert.equal(quote3Rejected.quoteVersion.status, 'rejected');
  assert.equal(quote3Rejected.quote.currentVersion, 2);

  // rejected -> revise permitido: nace v3 draft.
  const quote3V3 = (await request(
    running.base,
    `/api/quotes/${encodeURIComponent(quote3.quote.id)}/revise`,
    { method: 'POST' }
  )).data;

  assert.equal(quote3V3.quote.currentVersion, 3);
  assert.equal(quote3V3.quote.status, 'draft');

  // Historial: v1 issued, v2 rejected, v3 draft.
  const quote3History = (await request(
    running.base,
    `/api/quotes/${encodeURIComponent(quote3.quote.id)}`
  )).data;

  assert.equal(quote3History.versions.length, 3);

  assert.equal(quote3History.versions[0].quoteVersion.version, 1);
  assert.equal(quote3History.versions[0].quoteVersion.status, 'issued');

  assert.equal(quote3History.versions[1].quoteVersion.version, 2);
  assert.equal(quote3History.versions[1].quoteVersion.status, 'rejected');

  assert.equal(quote3History.versions[2].quoteVersion.version, 3);
  assert.equal(quote3History.versions[2].quoteVersion.status, 'draft');

  // Crear quote4 para comprobar que las revisiones de quote3 tampoco consumieron numeración
  const quote4 = (await request(running.base, '/api/quotes', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      clientId: c1.id,
      lines: [{ catalogItemId: 'pack-whatsapp-listo', quantity: 1, agreedUnitPriceCents: 9900 }]
    })
  }, 201)).data;
  assert.equal(quote4.quote.number, 'PRE-2026-0004');

  // -------------------------------------------------------
  // Eliminar borrador v1: desaparece presupuesto completo
  // -------------------------------------------------------

  const quote4HistoryBeforeDelete = (await request(
    running.base,
    `/api/quotes/${encodeURIComponent(quote4.quote.id)}`
  )).data;

  const quote4VersionId =
    quote4HistoryBeforeDelete.versions[0].quoteVersion.id;

  const deleteQuote4 = (await request(
    running.base,
    `/api/quotes/${encodeURIComponent(quote4.quote.id)}/draft`,
    { method: 'DELETE' }
  )).data;

  assert.equal(deleteQuote4.deletedQuote, true);
  assert.equal(deleteQuote4.quoteId, quote4.quote.id);
  assert.equal(deleteQuote4.deletedVersion, 1);

  // El presupuesto ya no debe poder consultarse.
  await request(
    running.base,
    `/api/quotes/${encodeURIComponent(quote4.quote.id)}`,
    {},
    404
  );

  // Tampoco deben quedar versiones ni líneas huérfanas.
  const workspaceAfterQuote4Delete = (await request(
    running.base,
    '/api/workspace'
  )).data;

  assert.equal(
    workspaceAfterQuote4Delete.quotes.some(
      (entry) => entry.id === quote4.quote.id
    ),
    false
  );

  assert.equal(
    workspaceAfterQuote4Delete.quoteVersions.some(
      (entry) => entry.quoteId === quote4.quote.id
    ),
    false
  );

  assert.equal(
    workspaceAfterQuote4Delete.quoteLines.some(
      (entry) => entry.quoteVersionId === quote4VersionId
    ),
    false
  );

  // La numeración eliminada NO se reutiliza.
  const quote5 = (await request(
    running.base,
    '/api/quotes',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        clientId: c1.id,
        lines: [{
          catalogItemId: 'pack-whatsapp-listo',
          quantity: 1,
          agreedUnitPriceCents: 9900
        }]
      })
    },
    201
  )).data;

  assert.equal(quote5.quote.number, 'PRE-2026-0005');
  assert.equal(quote5.quote.currentVersion, 1);
  assert.equal(quote5.quote.status, 'draft');

  // -------------------------------------------------------
  // Eliminar borrador v2: solo desaparece v2 y vuelve v1
  // -------------------------------------------------------

  const quote5Issued = (await request(
    running.base,
    `/api/quotes/${encodeURIComponent(quote5.quote.id)}/issue`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ issueDate: '2026-09-10' })
    }
  )).data;

  assert.equal(quote5Issued.quote.status, 'issued');
  assert.equal(quote5Issued.quote.currentVersion, 1);

  const quote5V2 = (await request(
    running.base,
    `/api/quotes/${encodeURIComponent(quote5.quote.id)}/revise`,
    { method: 'POST' }
  )).data;

  assert.equal(quote5V2.quote.currentVersion, 2);
  assert.equal(quote5V2.quote.status, 'draft');
  assert.equal(quote5V2.quoteVersion.version, 2);
  assert.equal(quote5V2.quoteVersion.status, 'draft');

  const quote5V2Id = quote5V2.quoteVersion.id;

  const deleteQuote5V2 = (await request(
    running.base,
    `/api/quotes/${encodeURIComponent(quote5.quote.id)}/draft`,
    { method: 'DELETE' }
  )).data;

  assert.equal(deleteQuote5V2.deletedQuote, false);
  assert.equal(deleteQuote5V2.deletedVersion, 2);
  assert.equal(deleteQuote5V2.quote.currentVersion, 1);
  assert.equal(deleteQuote5V2.quote.status, 'issued');
  assert.equal(deleteQuote5V2.quoteVersion.version, 1);
  assert.equal(deleteQuote5V2.quoteVersion.status, 'issued');

  // El historial vuelve a contener únicamente v1.
  const quote5HistoryAfterDelete = (await request(
    running.base,
    `/api/quotes/${encodeURIComponent(quote5.quote.id)}`
  )).data;

  assert.equal(quote5HistoryAfterDelete.versions.length, 1);
  assert.equal(
    quote5HistoryAfterDelete.versions[0].quoteVersion.version,
    1
  );
  assert.equal(
    quote5HistoryAfterDelete.versions[0].quoteVersion.status,
    'issued'
  );

  // No deben quedar restos de la v2 eliminada.
  const workspaceAfterQuote5V2Delete = (await request(
    running.base,
    '/api/workspace'
  )).data;

  assert.equal(
    workspaceAfterQuote5V2Delete.quoteVersions.some(
      (entry) => entry.id === quote5V2Id
    ),
    false
  );

  assert.equal(
    workspaceAfterQuote5V2Delete.quoteLines.some(
      (entry) => entry.quoteVersionId === quote5V2Id
    ),
    false
  );

  // Una versión que ya no está en borrador no se puede eliminar.
  await request(
    running.base,
    `/api/quotes/${encodeURIComponent(quote5.quote.id)}/draft`,
    { method: 'DELETE' },
    409
  );

  // Crear/revisar/eliminar versiones tampoco altera la secuencia PRE.
  const quote6 = (await request(
    running.base,
    '/api/quotes',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        clientId: c1.id,
        lines: [{
          catalogItemId: 'pack-whatsapp-listo',
          quantity: 1,
          agreedUnitPriceCents: 9900
        }]
      })
    },
    201
  )).data;

  assert.equal(quote6.quote.number, 'PRE-2026-0006');

  const lineInputs = [
    ['pack-whatsapp-listo', 'pack', 9900],
    ['pack-que-te-encuentren', 'pack', 19900],
    ['extra-seccion-web', 'extra', 5000],
    ['extra-rescate-digital', 'extra', 14900]
  ].map(([catalogItemId, lineType, agreedPriceCents]) => ({ catalogItemId, lineType, agreedPriceCents }));
  lineInputs.push({ catalogItemId: null, lineType: 'otro', name: 'Acompañamiento', description: 'Personalizado', basePriceCents: null, agreedPriceCents: 7500 });
  const projectResult = (await request(running.base, '/api/projects', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
    clientId: c1.id, name: 'Proyecto múltiple', status: 'En curso', progress: 20, dueDate: '2026-09-11', budgetLines: lineInputs
  }) }, 201)).data;
  assert.equal(projectResult.budgetLines.length, 5);
  assert.equal(projectResult.project.budgetCents, 57200);

  const kept = projectResult.budgetLines.filter((line) => line.catalogItemId !== 'extra-rescate-digital').map((line) => ({ ...line }));
  kept[0].agreedPriceCents = 9000;
  const patched = (await request(running.base, '/api/projects', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
    id: projectResult.project.id, clientId: c1.id, name: 'Proyecto múltiple', status: 'En curso', progress: 45, dueDate: '2026-09-12', budgetLines: kept
  }) })).data;
  assert.equal(patched.budgetLines.length, 4);
  assert.equal(patched.project.budgetCents, 41400);

  const linkedTask = (await request(running.base, '/api/tasks', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
    clientId: c1.id, projectId: projectResult.project.id, title: 'Preparar entrega', dueDate: '2026-09-11', priority: 'Alta', status: 'Activa'
  }) }, 201)).data.task;

  // --- INTEGRIDAD CLIENTE-PROYECTO EN TAREAS Y DOCUMENTOS ---
  // Tareas independientes y solo cliente continúan permitidas.
  const independentTask = (await request(running.base, '/api/tasks', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
    clientId: null, projectId: null, title: 'Tarea independiente QA', priority: 'Baja', status: 'Activa'
  }) }, 201)).data.task;
  assert.equal(independentTask.clientId, null);
  assert.equal(independentTask.projectId, null);

  const clientOnlyTask = (await request(running.base, '/api/tasks', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
    clientId: c2.id, projectId: null, title: 'Seguimiento cliente B', priority: 'Media', status: 'Activa'
  }) }, 201)).data.task;
  assert.equal(clientOnlyTask.clientId, c2.id);
  assert.equal(clientOnlyTask.projectId, null);

  const tasksBeforeInvalid = (await request(running.base, '/api/workspace')).data.tasks.length;

  // POST de tarea con cliente B y proyecto P (de cliente A) -> 400.
  const crossedTaskPost = await request(running.base, '/api/tasks', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
    clientId: c2.id, projectId: projectResult.project.id, title: 'Tarea cruzada inválida'
  }) }, 400);
  assert.match(crossedTaskPost.data.error, /no pertenece al cliente/i);

  // POST de tarea sin cliente pero con proyecto P -> 400.
  const missingClientTaskPost = await request(running.base, '/api/tasks', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
    clientId: null, projectId: projectResult.project.id, title: 'Tarea sin cliente'
  }) }, 400);
  assert.match(missingClientTaskPost.data.error, /cliente/i);

  assert.equal((await request(running.base, '/api/workspace')).data.tasks.length, tasksBeforeInvalid);

  // PATCH de tarea válida cambiando cliente a B mientras mantiene proyecto P -> 400.
  const crossedTaskPatch = await request(running.base, '/api/tasks', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
    id: linkedTask.id, clientId: c2.id
  }) }, 400);
  assert.match(crossedTaskPatch.data.error, /no pertenece al cliente/i);

  // PATCH de tarea válida quitando cliente mientras mantiene proyecto P -> 400.
  await request(running.base, '/api/tasks', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
    id: linkedTask.id, clientId: null
  }) }, 400);

  // PATCH de tarea de cliente B añadiendo proyecto P (de cliente A) -> 400.
  await request(running.base, '/api/tasks', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
    id: clientOnlyTask.id, projectId: projectResult.project.id
  }) }, 400);

  // PATCH válidos: reasignar a B quitando proyecto, pasar a independiente y volver a (A, P).
  const reassignedTask = (await request(running.base, '/api/tasks', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
    id: linkedTask.id, clientId: c2.id, projectId: null
  }) })).data.task;
  assert.equal(reassignedTask.clientId, c2.id);
  assert.equal(reassignedTask.projectId, null);

  const clearedTask = (await request(running.base, '/api/tasks', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
    id: linkedTask.id, clientId: null, projectId: null
  }) })).data.task;
  assert.equal(clearedTask.clientId, null);
  assert.equal(clearedTask.projectId, null);

  const relinkedTask = (await request(running.base, '/api/tasks', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
    id: linkedTask.id, clientId: c1.id, projectId: projectResult.project.id
  }) })).data.task;
  assert.equal(relinkedTask.clientId, c1.id);
  assert.equal(relinkedTask.projectId, projectResult.project.id);

  const notificationKey = 'task:test:2026-09-11:Alta:7';
  await request(running.base, '/api/notifications', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ keys: [notificationKey, notificationKey] }) });
  const notificationAgain = (await request(running.base, '/api/notifications', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ keys: [notificationKey] }) })).data;
  assert.equal(notificationAgain.notificationStates.filter((entry) => entry.notificationKey === notificationKey).length, 1);

const VALID_PDF_BYTES = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n');
const VALID_JPEG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0xff, 0xd9]);
const VALID_PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
const VALID_WEBP_BYTES = Buffer.concat([
  Buffer.from('RIFF'),
  Buffer.from([0x1a, 0x00, 0x00, 0x00]),
  Buffer.from('WEBP'),
  Buffer.from('VP8 '),
  Buffer.from([0x0e, 0x00, 0x00, 0x00, 0x00, 0x00])
]);

  const form = new FormData();
  form.set('clientId', c1.id);
  form.set('projectId', projectResult.project.id);
  form.set('category', 'Entrega');
  form.set('source', 'hortelano');
  form.set('documentDate', '2026-09-04');
  form.set('file', new Blob([VALID_PNG_BYTES], { type: 'image/png' }), 'prueba.png');
  const documentResult = (await request(running.base, '/api/documents', { method: 'POST', body: form }, 201)).data.document;
  const downloaded = await fetch(`${running.base}/api/documents/${encodeURIComponent(documentResult.id)}?download=1`);
  assert.equal(downloaded.status, 200);
  assert.equal(downloaded.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(downloaded.headers.get('content-security-policy'), "default-src 'none'; sandbox");
  assert.equal(downloaded.headers.get('cache-control'), 'private, no-store');
  assert.match(downloaded.headers.get('content-disposition') || '', /^attachment; filename="prueba\.png"; filename\*=UTF-8''prueba\.png$/);
  assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()), VALID_PNG_BYTES);

  // Visualización inline con cabeceras de aislamiento.
  const inlinePdfForm = new FormData();
  inlinePdfForm.set('clientId', c1.id);
  inlinePdfForm.set('file', new Blob([VALID_PDF_BYTES], { type: 'application/pdf' }), "factura (abril)'26.pdf");
  const inlinePdfDoc = (await request(running.base, '/api/documents', { method: 'POST', body: inlinePdfForm }, 201)).data.document;
  const inlineRes = await fetch(`${running.base}/api/documents/${encodeURIComponent(inlinePdfDoc.id)}`);
  assert.equal(inlineRes.status, 200);
  assert.equal(inlineRes.headers.get('content-security-policy'), "default-src 'none'; sandbox");
  assert.equal(inlineRes.headers.get('x-content-type-options'), 'nosniff');
  assert.match(inlineRes.headers.get('content-disposition') || '', /^inline; filename="factura-abril-26\.pdf"; filename\*=UTF-8''/);
  assert.deepEqual(Buffer.from(await inlineRes.arrayBuffer()), VALID_PDF_BYTES);

  // Dos documentos con el mismo nombre original: descargas independientes y borrado sin afectar al otro.
  const dupForm1 = new FormData();
  dupForm1.set('clientId', c1.id);
  const dupPdf1 = Buffer.concat([VALID_PDF_BYTES, Buffer.from('%uno')]);
  dupForm1.set('file', new Blob([dupPdf1], { type: 'application/pdf' }), 'duplicado.pdf');
  const dupDoc1 = (await request(running.base, '/api/documents', { method: 'POST', body: dupForm1 }, 201)).data.document;

  const dupForm2 = new FormData();
  dupForm2.set('clientId', c2.id);
  const dupPdf2 = Buffer.concat([VALID_PDF_BYTES, Buffer.from('%dos')]);
  dupForm2.set('file', new Blob([dupPdf2], { type: 'application/pdf' }), 'duplicado.pdf');
  const dupDoc2 = (await request(running.base, '/api/documents', { method: 'POST', body: dupForm2 }, 201)).data.document;

  const dupGet1 = await fetch(`${running.base}/api/documents/${encodeURIComponent(dupDoc1.id)}`);
  const dupGet2 = await fetch(`${running.base}/api/documents/${encodeURIComponent(dupDoc2.id)}`);
  assert.deepEqual(Buffer.from(await dupGet1.arrayBuffer()), dupPdf1);
  assert.deepEqual(Buffer.from(await dupGet2.arrayBuffer()), dupPdf2);

  // Path traversal / ID malformado / binario inexistente.
  await request(running.base, '/api/documents/..%2F..%2Fetc%2Fpasswd', {}, 404);
  await request(running.base, '/api/documents/%E0%A4%A', {}, 400);

  // Eliminación documental correcta de dupDoc1 sin afectar a dupDoc2.
  await request(running.base, `/api/documents/${encodeURIComponent(dupDoc1.id)}`, { method: 'DELETE' }, 200);
  await request(running.base, `/api/documents/${encodeURIComponent(dupDoc1.id)}`, {}, 404);
  const dupGet2AfterDelete = await fetch(`${running.base}/api/documents/${encodeURIComponent(dupDoc2.id)}`);
  assert.equal(dupGet2AfterDelete.status, 200);
  assert.deepEqual(Buffer.from(await dupGet2AfterDelete.arrayBuffer()), dupPdf2);

  // Documento válido sin proyecto.
  const noProjectForm = new FormData();
  noProjectForm.set('clientId', c2.id);
  noProjectForm.set('category', 'Documentación del cliente');
  noProjectForm.set('source', 'cliente');
  noProjectForm.set('file', new Blob([VALID_PDF_BYTES], { type: 'application/pdf' }), 'solo-cliente.pdf');
  const noProjectDoc = (await request(running.base, '/api/documents', { method: 'POST', body: noProjectForm }, 201)).data.document;
  assert.equal(noProjectDoc.clientId, c2.id);
  assert.equal(noProjectDoc.projectId, null);

  // JPEG (.jpg y .jpeg) y WebP válidos.
  for (const [filename, mime, bytes] of [
    ['foto.jpg', 'image/jpeg', VALID_JPEG_BYTES],
    ['foto.jpeg', 'image/jpeg', VALID_JPEG_BYTES],
    ['captura.webp', 'image/webp', VALID_WEBP_BYTES]
  ]) {
    const validImgForm = new FormData();
    validImgForm.set('clientId', c1.id);
    validImgForm.set('file', new Blob([bytes], { type: mime }), filename);
    const created = (await request(running.base, '/api/documents', { method: 'POST', body: validImgForm }, 201)).data.document;
    assert.equal(created.contentType, mime);
  }

  const docsBeforeInvalid = (await request(running.base, '/api/workspace')).data.documents.length;
  const filesBeforeInvalid = (await readdir(paths.documentDir)).sort();

  // MIME falsificado (HTML declarado como PDF) -> 400.
  const spoofedForm = new FormData();
  spoofedForm.set('clientId', c1.id);
  spoofedForm.set('file', new Blob([Buffer.from('<html><script>alert(1)</script></html>')], { type: 'application/pdf' }), 'falso.pdf');
  await request(running.base, '/api/documents', { method: 'POST', body: spoofedForm }, 400);

  // Extensión incompatible (bytes PNG declarados como image/png pero con .jpg) -> 400.
  const wrongExtForm = new FormData();
  wrongExtForm.set('clientId', c1.id);
  wrongExtForm.set('file', new Blob([VALID_PNG_BYTES], { type: 'image/png' }), 'invalido.jpg');
  await request(running.base, '/api/documents', { method: 'POST', body: wrongExtForm }, 400);

  // Archivo vacío -> 400.
  const emptyForm = new FormData();
  emptyForm.set('clientId', c1.id);
  emptyForm.set('file', new Blob([Buffer.alloc(0)], { type: 'application/pdf' }), 'vacio.pdf');
  await request(running.base, '/api/documents', { method: 'POST', body: emptyForm }, 400);

  // Archivo > 10 MB -> 413.
  const oversizedPdf = Buffer.concat([VALID_PDF_BYTES, Buffer.alloc(10 * 1024 * 1024 + 64, 0x20)]);
  const oversizedForm = new FormData();
  oversizedForm.set('clientId', c1.id);
  oversizedForm.set('file', new Blob([oversizedPdf], { type: 'application/pdf' }), 'enorme.pdf');
  await request(running.base, '/api/documents', { method: 'POST', body: oversizedForm }, 413);

  // Petición multipart por Transfer-Encoding: chunked sin Content-Length que supera el límite -> 413.
  const chunkedStatus = await new Promise((resolveStatus, rejectStatus) => {
    const boundary = '----hortelanoChunkedBoundary';
    const target = new URL(`${running.base}/api/documents`);
    const req = http.request({
      hostname: target.hostname,
      port: target.port,
      path: target.pathname,
      method: 'POST',
      headers: {
        'Content-Type': `multipart/form-data; boundary=${boundary}`
      }
    }, (res) => {
      res.on('error', (err) => {
        if (err.code === 'ECONNRESET') resolveStatus(res.statusCode);
        else rejectStatus(err);
      });
      res.resume();
      res.on('end', () => resolveStatus(res.statusCode));
    });
    req.on('error', (err) => {
      if (err.code === 'ECONNRESET') return;
      rejectStatus(err);
    });
    const headerPart = `--${boundary}\r\nContent-Disposition: form-data; name="clientId"\r\n\r\n${c1.id}\r\n--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="chunked.pdf"\r\nContent-Type: application/pdf\r\n\r\n%PDF-1.4\n`;
    req.write(headerPart);
    const chunk = Buffer.alloc(512 * 1024, 0x41);
    for (let i = 0; i < 24; i += 1) {
      if (req.destroyed) break;
      req.write(chunk);
    }
    if (!req.destroyed) req.end(`\r\n--${boundary}--\r\n`);
  });
  assert.equal(chunkedStatus, 413);

  // Petición con Content-Length incorrecto (menor que el cuerpo real, truncando el multipart) -> 400 sin archivo ni registro.
  const badLengthStatus = await new Promise((resolveStatus, rejectStatus) => {
    const boundary = '----hortelanoBadLenBoundary';
    const target = new URL(`${running.base}/api/documents`);
    const body = `--${boundary}\r\nContent-Disposition: form-data; name="clientId"\r\n\r\n${c1.id}\r\n--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="truncado.pdf"\r\nContent-Type: application/pdf\r\n\r\n%PDF-1.4\n`;
    const req = http.request({
      hostname: target.hostname,
      port: target.port,
      path: target.pathname,
      method: 'POST',
      headers: {
        'Content-Type': `multipart/form-data; boundary=${boundary}`,
        'Content-Length': String(64)
      }
    }, (res) => {
      res.on('error', (err) => {
        if (err.code === 'ECONNRESET') resolveStatus(res.statusCode);
        else rejectStatus(err);
      });
      res.resume();
      res.on('end', () => resolveStatus(res.statusCode));
    });
    req.on('error', rejectStatus);
    req.end(body.slice(0, 64));
  });
  assert.equal(badLengthStatus, 400);

  // Documento con cliente B y proyecto P (de cliente A) -> 400 sin registro ni archivo físico.
  const crossedDocForm = new FormData();
  crossedDocForm.set('clientId', c2.id);
  crossedDocForm.set('projectId', projectResult.project.id);
  crossedDocForm.set('category', 'Entrega');
  crossedDocForm.set('file', new Blob([VALID_PDF_BYTES], { type: 'application/pdf' }), 'cruzado.pdf');
  const crossedDocRes = await request(running.base, '/api/documents', { method: 'POST', body: crossedDocForm }, 400);
  assert.match(crossedDocRes.data.error, /no pertenece al cliente/i);

  // Documento sin cliente y con proyecto P -> 400 sin registro ni archivo físico.
  const missingClientDocForm = new FormData();
  missingClientDocForm.set('clientId', '');
  missingClientDocForm.set('projectId', projectResult.project.id);
  missingClientDocForm.set('category', 'Entrega');
  missingClientDocForm.set('file', new Blob([VALID_PDF_BYTES], { type: 'application/pdf' }), 'sin-cliente.pdf');
  const missingClientDocRes = await request(running.base, '/api/documents', { method: 'POST', body: missingClientDocForm }, 400);
  assert.match(missingClientDocRes.data.error, /cliente/i);

  assert.equal((await request(running.base, '/api/workspace')).data.documents.length, docsBeforeInvalid);
  assert.deepEqual((await readdir(paths.documentDir)).sort(), filesBeforeInvalid);

  // --- PROTECCIÓN DE CAMBIO DE CLIENTE EN PROYECTOS Y PRESUPUESTOS VINCULADOS (SPRINT 02) ---
  // 1. Proyecto sin recursos: PATCH cambiando clientId de A a B -> 200.
  const isolatedProject = (await request(running.base, '/api/projects', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      clientId: c1.id,
      name: 'Proyecto reasignable',
      status: 'Planificado',
      budgetLines: [{ catalogItemId: 'pack-whatsapp-listo', lineType: 'pack', agreedPriceCents: 9900 }]
    })
  }, 201)).data.project;

  const reassignedProject = (await request(running.base, '/api/projects', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id: isolatedProject.id, clientId: c2.id })
  })).data.project;
  assert.equal(reassignedProject.clientId, c2.id);

  // Devolvemos el proyecto a c1 para probar bloqueos individuales.
  await request(running.base, '/api/projects', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id: isolatedProject.id, clientId: c1.id })
  });

  // 2. Proyecto con solo tarea vinculada: cambio de cliente -> 409; no altera proyecto ni tarea.
  const isolatedTask = (await request(running.base, '/api/tasks', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ clientId: c1.id, projectId: isolatedProject.id, title: 'Tarea bloqueante' })
  }, 201)).data.task;

  const blockedByTask = await request(running.base, '/api/projects', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id: isolatedProject.id, clientId: c2.id })
  }, 409);
  assert.deepEqual(blockedByTask.data.details, { projectId: isolatedProject.id, tasks: 1, documents: 0, quotes: 0 });
  assert.match(blockedByTask.data.error, /1 tarea/i);

  const wsAfterBlockedTask = (await request(running.base, '/api/workspace')).data;
  assert.equal(wsAfterBlockedTask.projects.find((p) => p.id === isolatedProject.id).clientId, c1.id);
  assert.equal(wsAfterBlockedTask.tasks.find((t) => t.id === isolatedTask.id).clientId, c1.id);

  // 3. Proyecto con solo documento vinculado: cambio -> 409; no altera proyecto ni documento ni archivo físico.
  const projectOnlyDoc = (await request(running.base, '/api/projects', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      clientId: c1.id,
      name: 'Proyecto con doc',
      status: 'Planificado',
      budgetLines: [{ catalogItemId: 'pack-whatsapp-listo', lineType: 'pack', agreedPriceCents: 9900 }]
    })
  }, 201)).data.project;

  const docForm = new FormData();
  docForm.set('clientId', c1.id);
  docForm.set('projectId', projectOnlyDoc.id);
  docForm.set('file', new Blob([VALID_PDF_BYTES], { type: 'application/pdf' }), 'bloqueante.pdf');
  const docLinked = (await request(running.base, '/api/documents', { method: 'POST', body: docForm }, 201)).data.document;
  const filesSnapshot = (await readdir(paths.documentDir)).sort();

  const blockedByDoc = await request(running.base, '/api/projects', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id: projectOnlyDoc.id, clientId: c2.id })
  }, 409);
  assert.deepEqual(blockedByDoc.data.details, { projectId: projectOnlyDoc.id, tasks: 0, documents: 1, quotes: 0 });
  assert.match(blockedByDoc.data.error, /1 documento/i);

  const wsAfterBlockedDoc = (await request(running.base, '/api/workspace')).data;
  assert.equal(wsAfterBlockedDoc.projects.find((p) => p.id === projectOnlyDoc.id).clientId, c1.id);
  assert.equal(wsAfterBlockedDoc.documents.find((d) => d.id === docLinked.id).clientId, c1.id);
  assert.deepEqual((await readdir(paths.documentDir)).sort(), filesSnapshot);

  // 4. Proyecto con solo presupuesto vinculado: cambio -> 409; no altera proyecto ni presupuesto.
  // quoteCreated ya está aceptado para c1 y sin projectId.
  const projectFromQuote = (await request(running.base, `/api/quotes/${encodeURIComponent(quoteCreated.quote.id)}/project`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Proyecto desde presupuesto A' })
  }, 201)).data.project;

  const blockedByQuote = await request(running.base, '/api/projects', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id: projectFromQuote.id, clientId: c2.id })
  }, 409);
  assert.deepEqual(blockedByQuote.data.details, { projectId: projectFromQuote.id, tasks: 0, documents: 0, quotes: 1 });
  assert.match(blockedByQuote.data.error, /1 presupuesto/i);

  const wsAfterBlockedQuote = (await request(running.base, '/api/workspace')).data;
  assert.equal(wsAfterBlockedQuote.projects.find((p) => p.id === projectFromQuote.id).clientId, c1.id);
  assert.equal(wsAfterBlockedQuote.quotes.find((q) => q.id === quoteCreated.quote.id).clientId, c1.id);

  // 5. Proyecto con combinación de tareas, documentos y presupuestos: 409 con conteos exactos.
  await request(running.base, '/api/tasks', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ clientId: c1.id, projectId: projectFromQuote.id, title: 'Tarea combo 1' })
  }, 201);
  await request(running.base, '/api/tasks', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ clientId: c1.id, projectId: projectFromQuote.id, title: 'Tarea combo 2' })
  }, 201);
  const comboDocForm = new FormData();
  comboDocForm.set('clientId', c1.id);
  comboDocForm.set('projectId', projectFromQuote.id);
  comboDocForm.set('file', new Blob([VALID_PDF_BYTES], { type: 'application/pdf' }), 'combo.pdf');
  await request(running.base, '/api/documents', { method: 'POST', body: comboDocForm }, 201);

  const blockedCombo = await request(running.base, '/api/projects', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id: projectFromQuote.id, clientId: c2.id })
  }, 409);
  assert.deepEqual(blockedCombo.data.details, { projectId: projectFromQuote.id, tasks: 2, documents: 1, quotes: 1 });
  assert.match(blockedCombo.data.error, /2 tareas, 1 documento, 1 presupuesto/i);

  // 6. PATCH de nombre/estado/progreso sin cambiar cliente y con recursos asociados -> 200.
  const editedSameClient = (await request(running.base, '/api/projects', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      id: projectFromQuote.id,
      clientId: c1.id,
      name: 'Proyecto desde presupuesto A (editado)',
      status: 'En curso',
      progress: 35
    })
  })).data.project;
  assert.equal(editedSameClient.clientId, c1.id);
  assert.equal(editedSameClient.name, 'Proyecto desde presupuesto A (editado)');
  assert.equal(editedSameClient.status, 'En curso');
  assert.equal(editedSameClient.progress, 35);

  // 7. Presupuesto aceptado vinculado a proyecto: revisión bloqueada (409) y PATCH de clientId bloqueado (409).
  await request(running.base, `/api/quotes/${encodeURIComponent(quoteCreated.quote.id)}/revise`, { method: 'POST' }, 409);
  await request(running.base, '/api/quotes', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id: quoteCreated.quote.id, clientId: c2.id })
  }, 409);
  const quoteStillC1 = (await request(running.base, `/api/quotes/${encodeURIComponent(quoteCreated.quote.id)}`)).data.quote;
  assert.equal(quoteStillC1.clientId, c1.id);
  assert.equal(quoteStillC1.projectId, projectFromQuote.id);

  // Fase 2C — Descarga PDF de presupuestos (sin alterar el registro).
  const pdfRes = await fetch(`${running.base}/api/quotes/${encodeURIComponent(quoteCreated.quote.id)}/pdf`);
  assert.equal(pdfRes.status, 200);
  assert.equal(pdfRes.headers.get('content-type'), 'application/pdf');
  assert.match(pdfRes.headers.get('content-disposition') || '', /attachment;.*IOD-CORE-Presupuesto-PRE-/);
  assert.equal(pdfRes.headers.get('x-content-type-options'), 'nosniff');
  const pdfBytes = Buffer.from(await pdfRes.arrayBuffer());
  assert.equal(pdfBytes.subarray(0, 5).toString('latin1'), '%PDF-');

  await request(running.base, `/api/quotes/${encodeURIComponent(quoteCreated.quote.id)}/pdf?version=abc`, {}, 400);
  await request(running.base, `/api/quotes/${encodeURIComponent(quoteCreated.quote.id)}/pdf?version=99`, {}, 404);
  await request(running.base, '/api/quotes/quo_inexistente/pdf', {}, 404);
  const quoteAfterPdf = (await request(running.base, `/api/quotes/${encodeURIComponent(quoteCreated.quote.id)}`)).data.quote;
  assert.deepEqual(quoteAfterPdf, quoteStillC1);

  // Fase 2C — Descarte persistente de avisos vencidos sin borrar la tarea original.
  const overdueTask = (await request(running.base, '/api/tasks', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      title: 'Tarea vencida 2C',
      clientId: c1.id,
      projectId: projectFromQuote.id,
      priority: 'Alta',
      status: 'Activa',
      dueDate: '2026-01-10'
    })
  }, 201)).data.task;
  const overdueKey = `task:${overdueTask.id}:2026-01-10:Alta:7`;

  await request(running.base, '/api/notifications/dismiss', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({})
  }, 400);
  await request(running.base, '/api/notifications/dismiss', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ key: 'task:inexistente:2026-01-10:Alta:7' })
  }, 404);

  const dismissed1 = (await request(running.base, '/api/notifications/dismiss', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ key: overdueKey })
  })).data;
  assert.equal(dismissed1.dismissedKey, overdueKey);
  const state1 = dismissed1.notificationStates.find((entry) => entry.notificationKey === overdueKey);
  assert.ok(state1?.dismissedAt);

  // Idempotencia: repetir el descarte conserva la fecha original.
  const dismissed2 = (await request(running.base, '/api/notifications/dismiss', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ key: overdueKey })
  })).data;
  const state2 = dismissed2.notificationStates.find((entry) => entry.notificationKey === overdueKey);
  assert.equal(state2.dismissedAt, state1.dismissedAt);

  // Reinicio del servidor: el descarte y la tarea original persisten intactos.
  await stopServer(running.child);
  running = await startServer(paths);
  const wsAfterDismissRestart = (await request(running.base, '/api/workspace')).data;
  const persistedState = wsAfterDismissRestart.notificationStates.find((entry) => entry.notificationKey === overdueKey);
  assert.equal(persistedState?.dismissedAt, state1.dismissedAt);
  const persistedTask = wsAfterDismissRestart.tasks.find((entry) => entry.id === overdueTask.id);
  assert.equal(persistedTask?.dueDate, '2026-01-10');
  assert.equal(persistedTask?.status, 'Activa');

  // Fase 3A — Perfil de usuario y empresa + logotipo seguro.
  const initialIssuer = (await request(running.base, '/api/settings/issuer')).data.issuerProfile;
  assert.equal(initialIssuer.companyName, '');
  assert.equal(initialIssuer.logo, null);

  await request(running.base, '/api/settings/issuer', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'invalido', website: 'javascript:alert(1)', desconocido: 'x' })
  }, 400);

  const savedIssuer = (await request(running.base, '/api/settings/issuer', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      personalName: 'Elena Ruiz',
      companyName: 'Estudio Sur',
      legalName: 'Estudio Sur S.L.',
      taxId: 'B12345678',
      address: 'Calle Nueva 5',
      postalCode: '21001',
      localityName: 'Huelva',
      province: 'Huelva',
      country: 'España',
      email: 'elena@example.test',
      phone: '+34 600 111 222',
      website: 'https://example.test'
    })
  })).data.issuerProfile;
  assert.equal(savedIssuer.companyName, 'Estudio Sur');
  assert.equal(savedIssuer.website, 'https://example.test');

  // Rechazo de SVG y PNG corrupto.
  const badSvg = new FormData();
  badSvg.append('file', new Blob(['<svg></svg>'], { type: 'image/svg+xml' }), 'evil.svg');
  await request(running.base, '/api/settings/issuer/logo', { method: 'POST', body: badSvg }, 400);

  const badPng = new FormData();
  badPng.append('file', new Blob(['not-a-png'], { type: 'image/png' }), 'corrupt.png');
  await request(running.base, '/api/settings/issuer/logo', { method: 'POST', body: badPng }, 400);

  // Subida de PNG válido.
  const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
  const logoForm = new FormData();
  logoForm.append('file', new Blob([pngBytes], { type: 'image/png' }), 'mi logo.png');
  const uploadedIssuer = (await request(running.base, '/api/settings/issuer/logo', { method: 'POST', body: logoForm })).data.issuerProfile;
  assert.equal(uploadedIssuer.logo.contentType, 'image/png');
  assert.ok(!uploadedIssuer.logo.filename.includes('mi logo'));

  const logoGet = await fetch(`${running.base}/api/settings/issuer/logo`);
  assert.equal(logoGet.status, 200);
  assert.equal(logoGet.headers.get('content-type'), 'image/png');
  assert.equal(logoGet.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(logoGet.headers.get('content-security-policy'), "default-src 'none'; sandbox");

  // Sustitución por JPG válido: conserva el nuevo y un fallo posterior no borra el logo guardado.
  const jpgBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
  const jpgForm = new FormData();
  jpgForm.append('file', new Blob([jpgBytes], { type: 'image/jpeg' }), 'nuevo.jpg');
  const replacedIssuer = (await request(running.base, '/api/settings/issuer/logo', { method: 'POST', body: jpgForm })).data.issuerProfile;
  assert.equal(replacedIssuer.logo.contentType, 'image/jpeg');
  assert.notEqual(replacedIssuer.logo.filename, uploadedIssuer.logo.filename);

  const badAfterReplace = new FormData();
  badAfterReplace.append('file', new Blob(['bad'], { type: 'image/png' }), 'bad.png');
  await request(running.base, '/api/settings/issuer/logo', { method: 'POST', body: badAfterReplace }, 400);

  // Persistencia tras reinicio.
  await stopServer(running.child);
  running = await startServer(paths);
  const issuerAfterRestart = (await request(running.base, '/api/settings/issuer')).data.issuerProfile;
  assert.equal(issuerAfterRestart.companyName, 'Estudio Sur');
  assert.equal(issuerAfterRestart.logo.filename, replacedIssuer.logo.filename);

  // Eliminación segura del logotipo conservando los datos textuales.
  const deletedLogoIssuer = (await request(running.base, '/api/settings/issuer/logo', { method: 'DELETE' })).data.issuerProfile;
  assert.equal(deletedLogoIssuer.logo, null);
  assert.equal(deletedLogoIssuer.companyName, 'Estudio Sur');
  await request(running.base, '/api/settings/issuer/logo', {}, 404);

  // El presupuesto histórico no se ha visto alterado.
  const quoteStillUnchanged = (await request(running.base, `/api/quotes/${encodeURIComponent(quoteCreated.quote.id)}`)).data.quote;
  assert.deepEqual(quoteStillUnchanged, quoteStillC1);

  // Fase 3C — Preservación histórica de identidad empresarial y logotipo al emitir versiones.
  await request(running.base, '/api/settings/issuer', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      companyName: 'Empresa Alfa A',
      legalName: 'Empresa Alfa A S.L.',
      taxId: 'A11111111',
      address: 'Av. Uno 10',
      country: 'España',
      email: 'a@example.test',
      website: 'https://a.example.test'
    })
  });
  const logoAForm = new FormData();
  logoAForm.append('file', new Blob([pngBytes], { type: 'image/png' }), 'logo-a.png');
  await request(running.base, '/api/settings/issuer/logo', { method: 'POST', body: logoAForm });

  const qHist = (await request(running.base, '/api/quotes', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      clientId: c1.id,
      lines: [{ name: 'Servicio histórico', quantity: 1, agreedUnitPriceCents: 20000 }]
    })
  }, 201)).data;

  // Emitir v1 -> congela Empresa Histórica A + logotipo A en storage/issuer/history.
  const issuedV1 = (await request(running.base, `/api/quotes/${encodeURIComponent(qHist.quote.id)}/issue`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({})
  })).data;
  assert.equal(issuedV1.quoteVersion.issuerSnapshot.snapshotVersion, 2);
  assert.equal(issuedV1.quoteVersion.issuerSnapshot.companyName, 'Empresa Alfa A');
  assert.equal(issuedV1.quoteVersion.issuerSnapshot.taxId, 'A11111111');
  const logoAFile = issuedV1.quoteVersion.issuerSnapshot.logo.filename;
  assert.ok(logoAFile);

  // Cambiar a Empresa B y sustituir logo A por logo B.
  await request(running.base, '/api/settings/issuer', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      companyName: 'Empresa Actual B',
      legalName: 'Empresa Actual B S.L.',
      taxId: 'B22222222',
      address: 'Av. Dos 20',
      country: 'España',
      email: 'b@example.test',
      website: 'https://b.example.test'
    })
  });
  const logoBForm = new FormData();
  logoBForm.append('file', new Blob([jpgBytes], { type: 'image/jpeg' }), 'logo-b.jpg');
  await request(running.base, '/api/settings/issuer/logo', { method: 'POST', body: logoBForm });

  // Crear revisión v2 y emitirla -> congela Empresa Actual B + logotipo B.
  await request(running.base, `/api/quotes/${encodeURIComponent(qHist.quote.id)}/revise`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({})
  });
  const issuedV2 = (await request(running.base, `/api/quotes/${encodeURIComponent(qHist.quote.id)}/issue`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({})
  })).data;
  assert.equal(issuedV2.quoteVersion.version, 2);
  assert.equal(issuedV2.quoteVersion.issuerSnapshot.companyName, 'Empresa Actual B');
  assert.equal(issuedV2.quoteVersion.issuerSnapshot.taxId, 'B22222222');
  assert.notEqual(issuedV2.quoteVersion.issuerSnapshot.logo.filename, logoAFile);

  // Eliminar el logotipo vigente: v1 y v2 deben seguir descargando sus identidades y logos históricos.
  await request(running.base, '/api/settings/issuer/logo', { method: 'DELETE' });

  const detailAfterChange = (await request(running.base, `/api/quotes/${encodeURIComponent(qHist.quote.id)}`)).data;
  const v1Snap = detailAfterChange.versions[0].quoteVersion.issuerSnapshot;
  const v2Snap = detailAfterChange.versions[1].quoteVersion.issuerSnapshot;
  assert.equal(v1Snap.companyName, 'Empresa Alfa A');
  assert.equal(v1Snap.taxId, 'A11111111');
  assert.equal(v1Snap.logo.filename, logoAFile);
  assert.equal(v2Snap.companyName, 'Empresa Actual B');
  assert.equal(v2Snap.taxId, 'B22222222');

  const v1Pdf = await fetch(`${running.base}/api/quotes/${encodeURIComponent(qHist.quote.id)}/pdf?version=1`);
  assert.equal(v1Pdf.status, 200);
  const v1Bytes = Buffer.from(await v1Pdf.arrayBuffer());
  assert.equal(v1Bytes.subarray(0, 5).toString('latin1'), '%PDF-');
  assert.ok(v1Bytes.toString('latin1').includes('Empresa Alfa A'), 'El PDF v1 debe conservar la identidad A.');

  const v2Pdf = await fetch(`${running.base}/api/quotes/${encodeURIComponent(qHist.quote.id)}/pdf?version=2`);
  assert.equal(v2Pdf.status, 200);
  const v2Bytes = Buffer.from(await v2Pdf.arrayBuffer());
  assert.equal(v2Bytes.subarray(0, 5).toString('latin1'), '%PDF-');
  assert.ok(v2Bytes.toString('latin1').includes('Empresa Actual B'), 'El PDF v2 debe usar la identidad B.');

  await request(running.base, '/api/admin/reset', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ confirmation: 'RESETEAR' }) }, 400);
  assert.ok((await request(running.base, '/api/workspace')).data.clients.length > 0);

  const reset = (await request(running.base, '/api/admin/reset', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ confirmation: RESET_CONFIRMATION }) })).data.workspace;
  assert.equal(reset.user.name, 'Hortelano Digital');
  for (const key of ['clients', 'projects', 'tasks', 'documents', 'budgetLines', 'quotes', 'quoteVersions', 'quoteLines', 'notificationStates']) assert.deepEqual(reset[key], []);
  assert.deepEqual(await readdir(paths.documentDir), []);
  assert.deepEqual(await readdir(paths.backupDir), []);

  await stopServer(running.child);
  running = await startServer(paths);
  const afterRestart = (await request(running.base, '/api/workspace')).data;
  for (const key of ['clients', 'projects', 'tasks', 'documents', 'budgetLines', 'quotes', 'quoteVersions', 'quoteLines', 'notificationStates']) assert.deepEqual(afterRestart[key], []);
  assert.equal(afterRestart.demo, false);
  assert.deepEqual(await readdir(paths.documentDir), []);
  assert.deepEqual(await readdir(paths.backupDir), []);
  console.log('Smoke API superado: altas, edición, desglose, persistencia, documentos, alertas y restablecimiento.');
} catch (error) {
  console.error(running.getOutput());
  throw error;
} finally {
  await stopServer(running.child);
}
