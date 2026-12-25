import test from 'node:test';
import assert from 'node:assert/strict';
import { decorateAlertsWithState, deriveDueAlerts, notificationKeyForTask, TASK_ALERT_DAYS } from '../src/shared/alerts.js';
import { normalizeWorkspace } from '../src/server/workspace.js';

function task(id, priority, dueDate, status = 'Activa') {
  return { id, title: `Tarea ${id}`, priority, dueDate, status, clientId: 'c1', projectId: null };
}

const now = new Date(2026, 8, 4, 12, 0, 0);
const workspace = {
  clients: [{ id: 'c1', name: 'Cliente' }],
  projects: [
    { id: 'p-in', name: 'Proyecto límite', dueDate: '2026-09-11', status: 'En curso', clientId: 'c1' },
    { id: 'p-out', name: 'Proyecto fuera', dueDate: '2026-09-12', status: 'En curso', clientId: 'c1' },
    { id: 'p-done', name: 'Proyecto final', dueDate: '2026-09-05', status: 'Completado', clientId: 'c1' },
    { id: 'p-cancel', name: 'Proyecto cancelado', dueDate: '2026-09-05', status: 'Cancelado', clientId: 'c1' }
  ],
  tasks: [
    task('low-in', 'Baja', '2026-09-07'), task('low-out', 'Baja', '2026-09-08'),
    task('medium-in', 'Media', '2026-09-09'), task('medium-out', 'Media', '2026-09-10'),
    task('high-in', 'Alta', '2026-09-11'), task('high-out', 'Alta', '2026-09-12'),
    task('done', 'Alta', '2026-09-05', 'Completada'), task('cancel', 'Alta', '2026-09-05', 'Cancelada')
  ]
};

test('las tareas respetan exactamente 3, 5 y 7 días y los proyectos 7 días', () => {
  assert.deepEqual(TASK_ALERT_DAYS, { Baja: 3, Media: 5, Alta: 7 });
  const ids = deriveDueAlerts(workspace, now).map((alert) => alert.id).sort();
  assert.deepEqual(ids, ['high-in', 'low-in', 'medium-in', 'p-in'].sort());
});

test('los avisos incluyen nombre, vencimiento, enlace y una clave que cambia con fecha o prioridad', () => {
  const alert = deriveDueAlerts(workspace, now).find((entry) => entry.id === 'high-in');
  assert.equal(alert.name, 'Tarea high-in');
  assert.equal(alert.dueDate, '2026-09-11');
  assert.equal(alert.href, '/tareas?ficha=high-in');
  const original = notificationKeyForTask(workspace.tasks.find((entry) => entry.id === 'high-in'));
  assert.notEqual(original, notificationKeyForTask({ ...workspace.tasks[4], dueDate: '2026-09-10' }));
  assert.notEqual(original, notificationKeyForTask({ ...workspace.tasks[4], priority: 'Media' }));
});

test('la derivación elimina duplicados por clave', () => {
  const duplicate = { ...workspace.tasks[0] };
  const alerts = deriveDueAlerts({ ...workspace, tasks: [...workspace.tasks, duplicate] }, now);
  assert.equal(alerts.filter((alert) => alert.id === 'low-in').length, 1);
});

test('los registros antiguos sin dismissedAt siguen visibles y los descartados se ocultan', () => {
  const alerts = deriveDueAlerts(workspace, now);
  const lowAlert = alerts.find((entry) => entry.id === 'low-in');
  const highAlert = alerts.find((entry) => entry.id === 'high-in');
  const states = [
    { notificationKey: lowAlert.key, seenAt: '2026-09-01T10:00:00.000Z', readAt: '2026-09-01T11:00:00.000Z' },
    { notificationKey: highAlert.key, seenAt: '2026-09-01T10:00:00.000Z', readAt: '2026-09-01T11:00:00.000Z', dismissedAt: '2026-09-02T12:00:00.000Z' }
  ];
  const visible = decorateAlertsWithState(alerts, states);
  assert.ok(visible.some((entry) => entry.id === 'low-in'));
  assert.equal(visible.find((entry) => entry.id === 'low-in').dismissedAt, null);
  assert.ok(!visible.some((entry) => entry.id === 'high-in'));

  const withDismissed = decorateAlertsWithState(alerts, states, { includeDismissed: true });
  assert.equal(withDismissed.find((entry) => entry.id === 'high-in').dismissedAt, '2026-09-02T12:00:00.000Z');
});

test('si cambia la fecha o prioridad de una tarea descartada aparece el nuevo aviso', () => {
  const originalTask = workspace.tasks.find((entry) => entry.id === 'high-in');
  const oldKey = notificationKeyForTask(originalTask);
  const states = [{ notificationKey: oldKey, seenAt: '2026-09-01T10:00:00.000Z', dismissedAt: '2026-09-02T12:00:00.000Z' }];

  const updatedWorkspace = {
    ...workspace,
    tasks: workspace.tasks.map((entry) => entry.id === 'high-in' ? { ...entry, dueDate: '2026-09-10' } : entry)
  };
  const visible = decorateAlertsWithState(deriveDueAlerts(updatedWorkspace, now), states);
  assert.ok(visible.some((entry) => entry.id === 'high-in'));
});

test('normalizeWorkspace conserva campos existentes de notificationStates y normaliza dismissedAt', () => {
  const normalized = normalizeWorkspace({
    notificationStates: [
      { id: 'not_1', ownerId: 'local-owner', notificationKey: 'k1', seenAt: '2026-09-01T00:00:00.000Z', readAt: null },
      { id: 'not_2', ownerId: 'local-owner', notificationKey: 'k2', seenAt: '2026-09-01T00:00:00.000Z', readAt: '2026-09-01T01:00:00.000Z', dismissedAt: '2026-09-02T00:00:00.000Z' }
    ]
  });
  assert.equal(normalized.notificationStates[0].dismissedAt, null);
  assert.equal(normalized.notificationStates[0].seenAt, '2026-09-01T00:00:00.000Z');
  assert.equal(normalized.notificationStates[1].dismissedAt, '2026-09-02T00:00:00.000Z');
  assert.equal(normalized.notificationStates[1].readAt, '2026-09-01T01:00:00.000Z');
});
