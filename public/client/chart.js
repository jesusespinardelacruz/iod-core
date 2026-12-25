import { BRAND } from '../shared/brand.js';
import { escapeHtml } from '../shared/text.js';
import { formatMoney } from './format.js';

const GROUP_COLORS = BRAND.chartPalette;

function niceMaximum(value, minimum = 4) {
  const max = Math.max(minimum, value || 0);
  const magnitude = 10 ** Math.floor(Math.log10(max));
  const normalized = max / magnitude;
  const nice = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10;
  return nice * magnitude;
}

function linePath(points) {
  if (!points.length) return '';
  return points.map((point, index) => `${index ? 'L' : 'M'} ${point.x.toFixed(2)} ${point.y.toFixed(2)}`).join(' ');
}

function activeFilterText(series, options) {
  const pieces = [];
  pieces.push(`Agrupación: ${series.groupBy === 'locality' ? 'localidad' : 'tipo de negocio'}`);
  pieces.push(`Tipo: ${options.typeLabel || 'Todos'}`);
  pieces.push(`Localidad: ${options.localityLabel || 'Todas'}`);
  return pieces.join(' · ');
}

export function renderActivityChart(series, options = {}) {
  const width = 1000;
  const height = 360;
  const margin = { top: 24, right: 76, bottom: 72, left: 48 };
  const innerWidth = width - margin.left - margin.right;
  const innerHeight = height - margin.top - margin.bottom;
  const rows = series.rows;
  const countMax = niceMaximum(Math.max(0, ...rows.map((row) => Math.max(row.clientsTotal, row.projects))));
  const budgetMax = niceMaximum(Math.max(0, ...rows.map((row) => row.budgetCents)), 10_000);
  const step = rows.length ? innerWidth / rows.length : innerWidth;
  const barWidth = Math.min(38, Math.max(12, step * 0.48));
  const xAt = (index) => margin.left + step * index + step / 2;
  const countY = (value) => margin.top + innerHeight - (value / countMax) * innerHeight;
  const budgetY = (value) => margin.top + innerHeight - (value / budgetMax) * innerHeight;

  const grid = [];
  for (let index = 0; index <= 4; index += 1) {
    const ratio = index / 4;
    const y = margin.top + innerHeight - ratio * innerHeight;
    const count = Math.round(countMax * ratio);
    const budget = Math.round(budgetMax * ratio);
    grid.push(`
      <line x1="${margin.left}" y1="${y}" x2="${width - margin.right}" y2="${y}" class="chart-grid-line" />
      <text x="${margin.left - 10}" y="${y + 4}" text-anchor="end" class="chart-axis-label">${count}</text>
      <text x="${width - margin.right + 10}" y="${y + 4}" class="chart-axis-label">${escapeHtml(formatMoney(budget))}</text>
    `);
  }

  const bars = [];
  rows.forEach((row, rowIndex) => {
    let running = 0;
    series.groups.forEach((group, groupIndex) => {
      const value = Number(row.clients[group.key]) || 0;
      if (!value) return;
      const top = countY(running + value);
      const bottom = countY(running);
      const x = xAt(rowIndex) - barWidth / 2;
      const color = GROUP_COLORS[groupIndex % GROUP_COLORS.length];
      bars.push(`
        <rect x="${x}" y="${top}" width="${barWidth}" height="${Math.max(0, bottom - top)}" rx="3" fill="${color}" class="chart-bar">
          <title>${escapeHtml(`${row.label}: ${group.label}, ${value} ${value === 1 ? 'cliente' : 'clientes'}`)}</title>
        </rect>
      `);
      running += value;
    });
  });

  const projectPoints = rows.map((row, index) => ({ x: xAt(index), y: countY(row.projects), value: row.projects, label: row.label }));
  const budgetPoints = rows.map((row, index) => ({ x: xAt(index), y: budgetY(row.budgetCents), value: row.budgetCents, label: row.label }));
  const pointDots = [
    ...projectPoints.map((point) => `<circle cx="${point.x}" cy="${point.y}" r="4" class="chart-project-dot"><title>${escapeHtml(`${point.label}: ${point.value} ${point.value === 1 ? 'proyecto' : 'proyectos'}`)}</title></circle>`),
    ...budgetPoints.map((point) => `<circle cx="${point.x}" cy="${point.y}" r="3.5" class="chart-budget-dot"><title>${escapeHtml(`${point.label}: ${formatMoney(point.value)} de presupuesto contratado`)}</title></circle>`)
  ];

  const labels = rows.map((row, index) => {
    const visible = rows.length <= 12 || index % 2 === 0 || index === rows.length - 1;
    return visible
      ? `<text x="${xAt(index)}" y="${height - margin.bottom + 24}" text-anchor="middle" class="chart-x-label">${escapeHtml(row.label)}</text>`
      : '';
  });

  const legend = [
    ...series.groups.map((group, index) => `<span class="chart-legend-item"><span class="chart-swatch" style="--swatch:${GROUP_COLORS[index % GROUP_COLORS.length]}"></span>${escapeHtml(group.label)}</span>`),
    '<span class="chart-legend-item"><span class="chart-line-swatch chart-line-projects"></span>Proyectos</span>',
    '<span class="chart-legend-item"><span class="chart-line-swatch chart-line-budget"></span>Presupuesto contratado</span>'
  ].join('');

  const tableHeaders = series.groups.map((group) => `<th scope="col">Clientes · ${escapeHtml(group.label)}</th>`).join('');
  const tableRows = rows.map((row) => `<tr><th scope="row">${escapeHtml(row.label)}</th>${series.groups.map((group) => `<td>${row.clients[group.key] || 0}</td>`).join('')}<td>${row.projects}</td><td>${formatMoney(row.budgetCents)}</td></tr>`).join('');
  const filterText = activeFilterText(series, options);

  return `
    <div class="chart-context" aria-live="polite">${escapeHtml(filterText)}</div>
    <div class="activity-chart-scroll">
      <svg class="activity-chart" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="activity-chart-title activity-chart-desc">
        <title id="activity-chart-title">Actividad del negocio</title>
        <desc id="activity-chart-desc">Clientes incorporados, proyectos y presupuesto contratado. ${escapeHtml(filterText)}.</desc>
        ${grid.join('')}
        ${bars.join('')}
        <path d="${linePath(projectPoints)}" class="chart-project-line" />
        <path d="${linePath(budgetPoints)}" class="chart-budget-line" />
        ${pointDots.join('')}
        ${labels.join('')}
        <text x="${margin.left}" y="14" class="chart-axis-title">Clientes y proyectos</text>
        <text x="${width - margin.right}" y="14" text-anchor="end" class="chart-axis-title">Presupuesto</text>
      </svg>
    </div>
    <div class="chart-legend" aria-label="Leyenda del gráfico">${legend}</div>
    <table class="sr-only">
      <caption>Datos del gráfico de actividad. ${escapeHtml(filterText)}</caption>
      <thead><tr><th scope="col">Periodo</th>${tableHeaders}<th scope="col">Proyectos</th><th scope="col">Presupuesto contratado</th></tr></thead>
      <tbody>${tableRows}</tbody>
    </table>
  `;
}
