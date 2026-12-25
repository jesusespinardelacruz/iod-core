import test from 'node:test';
import assert from 'node:assert/strict';
import { createActivitySeries, distinctClientLocalities } from '../src/shared/analytics.js';

const workspace = {
  clients: [
    { id: 'c1', type: 'Hostelería', localityId: '21007', localityName: 'Aracena', province: 'Huelva', createdAt: '2026-09-02T10:00:00.000Z' },
    { id: 'c2', type: 'Turismo', localityId: '21004', localityName: 'Almonaster la Real', province: 'Huelva', createdAt: '2026-09-03T10:00:00.000Z' },
    { id: 'c3', type: 'Hostelería', localityId: '21007', localityName: 'Aracena', province: 'Huelva', createdAt: '2026-08-10T10:00:00.000Z' }
  ],
  projects: [
    { id: 'p1', createdAt: '2026-09-02T12:00:00.000Z', budgetCents: 9900 },
    { id: 'p2', createdAt: '2026-09-03T12:00:00.000Z', budgetCents: 19900 },
    { id: 'p3', createdAt: '2026-08-10T12:00:00.000Z', budgetCents: 5000 }
  ]
};

test('alternar días, semanas y meses conserva clientes, proyectos y presupuesto', () => {
  const now = new Date('2026-09-04T12:00:00.000Z');
  for (const period of ['days', 'weeks', 'months']) {
    const series = createActivitySeries(workspace, { period, now });
    assert.equal(series.rows.reduce((sum, row) => sum + row.clientsTotal, 0), period === 'days' ? 2 : 3);
    assert.equal(series.rows.reduce((sum, row) => sum + row.projects, 0), period === 'days' ? 2 : 3);
    assert.equal(series.rows.reduce((sum, row) => sum + row.budgetCents, 0), period === 'days' ? 29800 : 34800);
  }
});

test('los filtros de tipo y localidad se combinan con el periodo', () => {
  const series = createActivitySeries(workspace, {
    period: 'months', groupBy: 'type', typeFilter: 'Hostelería', localityFilter: '21007',
    now: new Date('2026-09-04T12:00:00.000Z')
  });
  assert.deepEqual(series.groups.map((group) => group.label), ['Hostelería']);
  assert.equal(series.rows.reduce((sum, row) => sum + row.clientsTotal, 0), 2);
  // Los filtros segmentan la métrica Clientes; proyectos y presupuesto siguen siendo las métricas globales del periodo.
  assert.equal(series.rows.reduce((sum, row) => sum + row.projects, 0), 3);
  assert.equal(series.rows.reduce((sum, row) => sum + row.budgetCents, 0), 34800);
});

test('las localidades distinguen provincia y usan el identificador estable', () => {
  assert.deepEqual(distinctClientLocalities(workspace.clients), [
    { key: '21004', label: 'Almonaster la Real · Huelva' },
    { key: '21007', label: 'Aracena · Huelva' }
  ]);
});
