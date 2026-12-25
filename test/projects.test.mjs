import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildProjectSubmitPayload,
  formatLinkedResourceCounts,
  formatProjectPatchError,
  projectClientLockState,
  projectLinkedResourceCounts
} from '../src/shared/projects.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

function sampleWorkspace() {
  return {
    clients: [
      { id: 'cli_a', name: 'Cliente A' },
      { id: 'cli_b', name: 'Cliente B' }
    ],
    projects: [
      { id: 'pro_1', clientId: 'cli_a', name: 'Proyecto 1', status: 'Planificado', progress: 10, dueDate: '2026-10-01' }
    ],
    tasks: [],
    documents: [],
    quotes: []
  };
}

test('proyecto nuevo y proyecto sin recursos vinculados permiten seleccionar cliente', () => {
  const workspace = sampleWorkspace();
  const project = workspace.projects[0];

  const newProjectLock = projectClientLockState(workspace, null);
  assert.equal(newProjectLock.locked, false);
  assert.equal(newProjectLock.reason, '');

  const unlinkedLock = projectClientLockState(workspace, project);
  assert.equal(unlinkedLock.locked, false);
  assert.deepEqual(unlinkedLock.counts, { tasks: 0, documents: 0, quotes: 0, total: 0 });

  const payload = buildProjectSubmitPayload({
    existing: project,
    formValues: { clientId: 'cli_b', name: 'Proyecto 1', status: 'En curso', progress: '25', dueDate: '2026-10-05' },
    lines: [{ id: 'lin_1', catalogItemId: null, lineType: 'otro', name: 'Servicio', description: '', basePriceCents: null, agreedPriceCents: 5000, billingPeriod: null }]
  });
  assert.equal(payload.clientId, 'cli_b');
});

test('proyecto con tareas bloquea cambio de cliente y preserva clientId al enviar', () => {
  const workspace = sampleWorkspace();
  workspace.tasks.push(
    { id: 'tar_1', clientId: 'cli_a', projectId: 'pro_1', title: 'T1' },
    { id: 'tar_2', clientId: 'cli_a', projectId: 'pro_1', title: 'T2' }
  );
  const lock = projectClientLockState(workspace, workspace.projects[0]);
  assert.equal(lock.locked, true);
  assert.deepEqual(lock.counts, { tasks: 2, documents: 0, quotes: 0, total: 2 });
  assert.match(lock.reason, /2 tareas/i);

  // Simula FormData cuando <select name="clientId" disabled> no envía valor o si se usa el input oculto.
  const payload = buildProjectSubmitPayload({
    existing: workspace.projects[0],
    formValues: { name: 'Nombre editado', status: 'En curso', progress: '50', dueDate: '2026-10-15' },
    lines: [{ id: 'lin_1', catalogItemId: null, lineType: 'otro', name: 'Servicio', description: '', basePriceCents: null, agreedPriceCents: 9900, billingPeriod: null }]
  });
  assert.equal(payload.clientId, 'cli_a');
  assert.equal(payload.name, 'Nombre editado');
  assert.equal(payload.status, 'En curso');
  assert.equal(payload.progress, 50);
});

test('proyecto con documentos o presupuestos bloquea cambio de cliente con conteos exactos', () => {
  const workspace = sampleWorkspace();
  workspace.documents.push({ id: 'doc_1', clientId: 'cli_a', projectId: 'pro_1', name: 'doc.pdf' });

  const docLock = projectClientLockState(workspace, workspace.projects[0]);
  assert.equal(docLock.locked, true);
  assert.deepEqual(docLock.counts, { tasks: 0, documents: 1, quotes: 0, total: 1 });
  assert.match(docLock.reason, /1 documento/i);

  workspace.documents = [];
  workspace.quotes.push({ id: 'quo_1', clientId: 'cli_a', projectId: 'pro_1', number: 'PRE-2026-0001' });

  const quoteLock = projectClientLockState(workspace, workspace.projects[0]);
  assert.equal(quoteLock.locked, true);
  assert.deepEqual(quoteLock.counts, { tasks: 0, documents: 0, quotes: 1, total: 1 });
  assert.match(quoteLock.reason, /1 presupuesto/i);

  workspace.tasks.push({ id: 'tar_1', clientId: 'cli_a', projectId: 'pro_1', title: 'T1' });
  workspace.documents.push({ id: 'doc_1', clientId: 'cli_a', projectId: 'pro_1', name: 'doc.pdf' });
  const counts = projectLinkedResourceCounts(workspace, 'pro_1');
  assert.equal(formatLinkedResourceCounts(counts), '1 tarea, 1 documento, 1 presupuesto');
});

test('error HTTP 409 se formatea de forma comprensible y el formulario conserva los datos sin cerrarse', async () => {
  const conflictError = Object.assign(
    new Error('No se puede cambiar el cliente de este proyecto porque tiene recursos vinculados (1 tarea).'),
    { status: 409, details: { projectId: 'pro_1', tasks: 1, documents: 0, quotes: 0 } }
  );
  assert.equal(
    formatProjectPatchError(conflictError),
    'No se puede cambiar el cliente de este proyecto porque tiene recursos vinculados (1 tarea).'
  );

  const genericConflict = Object.assign(
    new Error('Conflicto de recursos'),
    { status: 409, details: { projectId: 'pro_1', tasks: 2, documents: 1, quotes: 0 } }
  );
  assert.equal(
    formatProjectPatchError(genericConflict),
    'Conflicto de recursos (2 tareas, 1 documento).'
  );

  // Verifica que openProjectForm integra bloqueo preventivo, input oculto y manejo de errores sin cerrar modal.
  const appSource = await readFile(resolve(ROOT, 'src/client/app.js'), 'utf8');
  assert.match(appSource, /projectClientLockState\(state\.workspace,\s*existing\)/);
  assert.match(appSource, /<input type="hidden" name="clientId"/);
  assert.match(appSource, /buildProjectSubmitPayload\(\{\s*existing,\s*formValues:\s*values,\s*lines\s*\}\)/);
  assert.match(appSource, /formError\(panel,\s*formatProjectPatchError\(error\)\)/);
});

test('las notificaciones quedan por debajo del modal, no interceptan huecos y reprograman el cierre tras mouseleave', async () => {
  const cssSource = await readFile(resolve(ROOT, 'src/client/styles.css'), 'utf8');
  const modalZMatch = cssSource.match(/\.modal-backdrop\s*\{[^}]*z-index:\s*(\d+)/);
  const toastRegionMatch = cssSource.match(/\.toast-region\s*\{([^}]*)\}/);
  const toastMatch = cssSource.match(/\.toast\s*\{([^}]*)\}/);
  assert.ok(modalZMatch && toastRegionMatch && toastMatch);

  const modalZ = Number(modalZMatch[1]);
  const toastZMatch = toastRegionMatch[1].match(/z-index:\s*(\d+)/);
  assert.ok(toastZMatch);
  assert.ok(Number(toastZMatch[1]) < modalZ, `toast-region z-index (${toastZMatch[1]}) debe ser menor que modal-backdrop (${modalZ})`);
  assert.match(toastRegionMatch[1], /pointer-events:\s*none/);
  assert.match(toastMatch[1], /pointer-events:\s*auto/);

  const appSource = await readFile(resolve(ROOT, 'src/client/app.js'), 'utf8');
  assert.match(appSource, /addEventListener\('mouseenter',\s*pauseRemoval\)/);
  assert.match(appSource, /addEventListener\('mouseleave',\s*scheduleRemoval\)/);
});
