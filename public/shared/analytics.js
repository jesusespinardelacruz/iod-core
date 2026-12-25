import { BUSINESS_TYPES } from './brand.js';
import { normalizeSearch } from './text.js';

const DAY_MS = 86_400_000;

function utcDay(value) {
  const date = value instanceof Date ? new Date(value) : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

function startOfWeek(date) {
  const result = utcDay(date);
  const day = result.getUTCDay() || 7;
  result.setUTCDate(result.getUTCDate() - day + 1);
  return result;
}

function startOfMonth(date) {
  const result = utcDay(date);
  result.setUTCDate(1);
  return result;
}

function addDays(date, amount) {
  return new Date(date.getTime() + amount * DAY_MS);
}

function addMonths(date, amount) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + amount, 1));
}

function formatBucketLabel(date, period) {
  if (period === 'days') {
    return new Intl.DateTimeFormat('es-ES', { day: '2-digit', month: 'short', timeZone: 'UTC' })
      .format(date)
      .replace('.', '');
  }
  if (period === 'weeks') {
    const end = addDays(date, 6);
    const startLabel = new Intl.DateTimeFormat('es-ES', { day: '2-digit', month: 'short', timeZone: 'UTC' }).format(date).replace('.', '');
    const endLabel = new Intl.DateTimeFormat('es-ES', { day: '2-digit', month: 'short', timeZone: 'UTC' }).format(end).replace('.', '');
    return `${startLabel}–${endLabel}`;
  }
  return new Intl.DateTimeFormat('es-ES', { month: 'short', year: '2-digit', timeZone: 'UTC' })
    .format(date)
    .replace('.', '');
}

export function createTimeBuckets(period = 'months', now = new Date()) {
  const reference = utcDay(now) ?? utcDay(new Date());
  const buckets = [];
  if (period === 'days') {
    const first = addDays(reference, -13);
    for (let index = 0; index < 14; index += 1) {
      const start = addDays(first, index);
      buckets.push({ key: start.toISOString().slice(0, 10), start, end: addDays(start, 1), label: formatBucketLabel(start, period) });
    }
    return buckets;
  }
  if (period === 'weeks') {
    const current = startOfWeek(reference);
    const first = addDays(current, -77);
    for (let index = 0; index < 12; index += 1) {
      const start = addDays(first, index * 7);
      buckets.push({ key: start.toISOString().slice(0, 10), start, end: addDays(start, 7), label: formatBucketLabel(start, period) });
    }
    return buckets;
  }
  const current = startOfMonth(reference);
  const first = addMonths(current, -11);
  for (let index = 0; index < 12; index += 1) {
    const start = addMonths(first, index);
    buckets.push({ key: `${start.getUTCFullYear()}-${String(start.getUTCMonth() + 1).padStart(2, '0')}`, start, end: addMonths(start, 1), label: formatBucketLabel(start, 'months') });
  }
  return buckets;
}

function dateInBucket(value, bucket) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return false;
  return date >= bucket.start && date < bucket.end;
}

export function clientLocalityKey(client) {
  return client.localityId || normalizeSearch(`${client.localityName || client.city || ''}|${client.province || ''}`) || 'sin-localidad';
}

export function clientLocalityLabel(client) {
  const name = client.localityName || client.city || 'Sin localidad';
  return client.province ? `${name} · ${client.province}` : name;
}

function clientGroup(client, groupBy) {
  if (groupBy === 'locality') {
    return { key: clientLocalityKey(client), label: clientLocalityLabel(client) };
  }
  return { key: client.type || 'Sin tipo', label: client.type || 'Sin tipo' };
}

function clientMatches(client, filters) {
  if (filters.type && filters.type !== 'all' && client.type !== filters.type) return false;
  if (filters.locality && filters.locality !== 'all' && clientLocalityKey(client) !== filters.locality) return false;
  return true;
}

export function createActivitySeries(workspace, options = {}) {
  const period = ['days', 'weeks', 'months'].includes(options.period) ? options.period : 'months';
  const groupBy = options.groupBy === 'locality' ? 'locality' : 'type';
  const filters = {
    type: options.typeFilter || 'all',
    locality: options.localityFilter || 'all'
  };
  const buckets = createTimeBuckets(period, options.now || new Date());
  const clients = Array.isArray(workspace?.clients) ? workspace.clients.filter((client) => clientMatches(client, filters)) : [];
  const projects = Array.isArray(workspace?.projects) ? workspace.projects : [];

  const discovered = new Map();
  for (const client of clients) {
    const group = clientGroup(client, groupBy);
    discovered.set(group.key, group.label);
  }
  const groupKeys = [...discovered.keys()].sort((left, right) => {
    if (groupBy === 'type') {
      const leftIndex = BUSINESS_TYPES.indexOf(left);
      const rightIndex = BUSINESS_TYPES.indexOf(right);
      if (leftIndex !== -1 || rightIndex !== -1) return (leftIndex === -1 ? 99 : leftIndex) - (rightIndex === -1 ? 99 : rightIndex);
    }
    return String(discovered.get(left)).localeCompare(String(discovered.get(right)), 'es');
  });
  const groups = groupKeys.map((key) => ({ key, label: discovered.get(key) }));

  const rows = buckets.map((bucket) => {
    const groupedClients = Object.fromEntries(groupKeys.map((key) => [key, 0]));
    for (const client of clients) {
      if (!client.createdAt || !dateInBucket(client.createdAt, bucket)) continue;
      const group = clientGroup(client, groupBy);
      groupedClients[group.key] = (groupedClients[group.key] || 0) + 1;
    }
    const bucketProjects = projects.filter((project) => project.createdAt && dateInBucket(project.createdAt, bucket));
    return {
      key: bucket.key,
      label: bucket.label,
      start: bucket.start.toISOString(),
      clients: groupedClients,
      clientsTotal: Object.values(groupedClients).reduce((sum, value) => sum + value, 0),
      projects: bucketProjects.length,
      budgetCents: bucketProjects.reduce((sum, project) => sum + (Number(project.budgetCents) || 0), 0)
    };
  });

  return { period, groupBy, filters, groups, rows };
}

export function distinctClientLocalities(clients = []) {
  const map = new Map();
  for (const client of clients) {
    const key = clientLocalityKey(client);
    if (key === 'sin-localidad') continue;
    map.set(key, clientLocalityLabel(client));
  }
  return [...map.entries()]
    .map(([key, label]) => ({ key, label }))
    .sort((left, right) => left.label.localeCompare(right.label, 'es'));
}
