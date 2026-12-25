import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { BUSINESS_TYPES } from '../src/shared/brand.js';
import { WORKSPACE_SCHEMA_VERSION } from '../src/shared/constants.js';
import { normalizeWorkspace } from '../src/server/workspace.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

const ids = (items = []) => new Set(items.map((item) => item.id));
const unique = (items = [], label, issues) => {
  const values = items.map((item) => item.id);
  if (new Set(values).size !== values.length) issues.push(`${label}: hay identificadores duplicados.`);
};

export function inspectWorkspaceData(rawWorkspace, { file = null } = {}) {
  const issues = [];
  const warnings = [];
  const fileSchemaVersion = rawWorkspace?.schemaVersion;

  if (typeof fileSchemaVersion !== 'number') {
    issues.push('schemaVersion ausente o no numérico en el archivo.');
  } else if (fileSchemaVersion > WORKSPACE_SCHEMA_VERSION) {
    issues.push(`schemaVersion=${fileSchemaVersion} en disco es superior a la versión soportada ${WORKSPACE_SCHEMA_VERSION}.`);
  } else if (fileSchemaVersion < WORKSPACE_SCHEMA_VERSION) {
    warnings.push(`schemaVersion en disco es ${fileSchemaVersion}; la versión vigente es ${WORKSPACE_SCHEMA_VERSION}. Normalizado en memoria sin alterar el archivo.`);
  }

  const workspace = normalizeWorkspace(rawWorkspace);

  if (workspace.demo !== false) issues.push('demo debe ser false.');

  if (!workspace.businessProfile || typeof workspace.businessProfile !== 'object') {
    issues.push('businessProfile no es un objeto.');
  } else {
    if (typeof workspace.businessProfile.tradeName !== 'string') issues.push('businessProfile.tradeName debe ser texto.');
  }

  if (!workspace.quoteSequences || typeof workspace.quoteSequences !== 'object' || Array.isArray(workspace.quoteSequences)) {
    issues.push('quoteSequences no es un objeto.');
  }

  const collectionKeys = ['clients', 'projects', 'tasks', 'documents', 'budgetLines', 'quotes', 'quoteVersions', 'quoteLines', 'notificationStates'];
  for (const key of collectionKeys) {
    if (!Array.isArray(workspace[key])) issues.push(`${key} no es una colección.`);
    else unique(workspace[key], key, issues);
  }

  const clientIds = ids(workspace.clients);
  const projectsById = new Map((workspace.projects ?? []).map((project) => [project.id, project]));
  const projectIds = new Set(projectsById.keys());
  const quoteIds = ids(workspace.quotes);
  const quoteVersionIds = ids(workspace.quoteVersions);

  for (const client of workspace.clients ?? []) {
    if (!BUSINESS_TYPES.includes(client.type)) issues.push(`Cliente ${client.id}: tipo no permitido “${client.type}”.`);
    const localityParts = [client.localityId, client.localityName, client.provinceCode, client.province].filter(Boolean);
    if (localityParts.length && localityParts.length !== 4) issues.push(`Cliente ${client.id}: localidad incompleta.`);
    if (client.localityId && (!/^\d{5}$/.test(client.localityId) || !client.localityId.startsWith(client.provinceCode))) issues.push(`Cliente ${client.id}: código INE incoherente.`);
  }

  for (const project of workspace.projects ?? []) {
    if (!clientIds.has(project.clientId)) issues.push(`Proyecto ${project.id}: cliente inexistente ${project.clientId}.`);
    if (project.dueDate && !/^\d{4}-\d{2}-\d{2}$/.test(project.dueDate)) issues.push(`Proyecto ${project.id}: fecha no estándar ${project.dueDate}.`);
    const lines = (workspace.budgetLines ?? []).filter((line) => line.projectId === project.id);
    if (lines.length) {
      const expected = lines.reduce((sum, line) => sum + (Number(line.agreedPriceCents) || 0), 0);
      if (expected !== project.budgetCents) issues.push(`Proyecto ${project.id}: total ${project.budgetCents}, líneas ${expected}.`);
    }
  }

  for (const task of workspace.tasks ?? []) {
    if (task.clientId && !clientIds.has(task.clientId)) issues.push(`Tarea ${task.id}: cliente inexistente ${task.clientId}.`);
    if (task.projectId) {
      const project = projectsById.get(task.projectId);
      if (!project) {
        issues.push(`Tarea ${task.id}: proyecto inexistente ${task.projectId}.`);
      } else if (!task.clientId) {
        issues.push(`Tarea ${task.id}: vinculada al proyecto ${task.projectId} sin cliente.`);
      } else if (task.clientId !== project.clientId) {
        issues.push(`Tarea ${task.id}: cliente ${task.clientId} no coincide con el cliente ${project.clientId} del proyecto ${task.projectId}.`);
      }
    }
  }

  for (const document of workspace.documents ?? []) {
    if (document.clientId && !clientIds.has(document.clientId)) issues.push(`Documento ${document.id}: cliente inexistente ${document.clientId}.`);
    if (document.projectId) {
      const project = projectsById.get(document.projectId);
      if (!project) {
        issues.push(`Documento ${document.id}: proyecto inexistente ${document.projectId}.`);
      } else if (!document.clientId) {
        issues.push(`Documento ${document.id}: vinculado al proyecto ${document.projectId} sin cliente.`);
      } else if (document.clientId !== project.clientId) {
        issues.push(`Documento ${document.id}: cliente ${document.clientId} no coincide con el cliente ${project.clientId} del proyecto ${document.projectId}.`);
      }
    }
  }

  for (const line of workspace.budgetLines ?? []) {
    if (!projectIds.has(line.projectId)) issues.push(`Línea ${line.id}: proyecto inexistente ${line.projectId}.`);
    if (!line.name) issues.push(`Línea ${line.id}: falta nombre.`);
    if (!Number.isFinite(Number(line.agreedPriceCents)) || Number(line.agreedPriceCents) < 0) issues.push(`Línea ${line.id}: precio acordado inválido.`);
  }

  for (const quote of workspace.quotes ?? []) {
    if (!clientIds.has(quote.clientId)) issues.push(`Presupuesto ${quote.id}: cliente inexistente ${quote.clientId}.`);
    if (quote.projectId) {
      const project = projectsById.get(quote.projectId);
      if (!project) {
        issues.push(`Presupuesto ${quote.id}: proyecto inexistente ${quote.projectId}.`);
      } else if (quote.clientId !== project.clientId) {
        issues.push(`Presupuesto ${quote.id}: cliente ${quote.clientId} no coincide con el cliente ${project.clientId} del proyecto ${quote.projectId}.`);
      }
    }
    if (!/^PRE-\d{4}-\d{4,}$/.test(quote.number || '')) issues.push(`Presupuesto ${quote.id}: formato de número no estándar “${quote.number}”.`);
  }

  for (const version of workspace.quoteVersions ?? []) {
    if (!quoteIds.has(version.quoteId)) issues.push(`Versión ${version.id}: presupuesto inexistente ${version.quoteId}.`);
    const lines = (workspace.quoteLines ?? []).filter((line) => line.quoteVersionId === version.id);
    const expectedBase = lines.reduce((sum, line) => sum + (Number(line.lineTotalCents) || 0), 0);
    if (expectedBase !== version.baseCents) issues.push(`Versión ${version.id}: baseCents=${version.baseCents}, líneas=${expectedBase}.`);

    const expectedVat = version.vatEnabled ? Math.round((version.baseCents * (Number(version.vatRate) || 0)) / 100) : 0;
    if (expectedVat !== version.vatCents) issues.push(`Versión ${version.id}: vatCents=${version.vatCents}, esperado=${expectedVat}.`);

    const expectedWithholding = version.withholdingEnabled ? Math.round((version.baseCents * (Number(version.withholdingRate) || 0)) / 100) : 0;
    if (expectedWithholding !== version.withholdingCents) issues.push(`Versión ${version.id}: withholdingCents=${version.withholdingCents}, esperado=${expectedWithholding}.`);

    const expectedTotal = version.baseCents + version.vatCents - version.withholdingCents;
    if (expectedTotal !== version.totalCents) issues.push(`Versión ${version.id}: totalCents=${version.totalCents}, esperado=${expectedTotal}.`);
  }

  for (const line of workspace.quoteLines ?? []) {
    if (!quoteVersionIds.has(line.quoteVersionId)) issues.push(`Línea de presupuesto ${line.id}: versión inexistente ${line.quoteVersionId}.`);
    if (!line.name) issues.push(`Línea de presupuesto ${line.id}: falta nombre.`);
    if (!Number.isInteger(Number(line.quantity)) || Number(line.quantity) < 1) issues.push(`Línea de presupuesto ${line.id}: quantity debe ser entero >= 1.`);
    const expectedLineTotal = Number(line.quantity) * Number(line.agreedUnitPriceCents);
    if (expectedLineTotal !== line.lineTotalCents) issues.push(`Línea de presupuesto ${line.id}: lineTotalCents=${line.lineTotalCents}, esperado=${expectedLineTotal}.`);
  }

  const projectBudget = (workspace.projects ?? []).reduce((sum, item) => sum + (Number(item.budgetCents) || 0), 0);
  const lineBudget = (workspace.budgetLines ?? []).reduce((sum, item) => sum + (Number(item.agreedPriceCents) || 0), 0);
  if (projectBudget !== lineBudget && workspace.projects?.every((project) => workspace.budgetLines?.some((line) => line.projectId === project.id))) {
    issues.push(`Descuadre global de presupuesto: proyectos=${projectBudget}, líneas=${lineBudget}.`);
  }

  const quoteBaseBudget = (workspace.quoteVersions ?? []).reduce((sum, item) => sum + (Number(item.baseCents) || 0), 0);
  const quoteLinesBudget = (workspace.quoteLines ?? []).reduce((sum, item) => sum + (Number(item.lineTotalCents) || 0), 0);

  return {
    file,
    schemaVersion: fileSchemaVersion ?? workspace.schemaVersion,
    counts: Object.fromEntries(collectionKeys.map((key) => [key, workspace[key]?.length ?? 0])),
    projectBudget: { projectCents: projectBudget, lineCents: lineBudget, matches: projectBudget === lineBudget },
    quotesBudget: { versionBaseCents: quoteBaseBudget, quoteLinesCents: quoteLinesBudget, matches: quoteBaseBudget === quoteLinesBudget },
    issues,
    warnings
  };
}

export async function inspectWorkspaceFile(customFile = null) {
  const file = resolve(customFile || process.env.DATA_FILE || `${ROOT}/data/workspace.json`);
  let raw;
  try {
    raw = await readFile(file, 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') {
      return {
        file,
        schemaVersion: null,
        counts: {},
        projectBudget: { projectCents: 0, lineCents: 0, matches: true },
        quotesBudget: { versionBaseCents: 0, quoteLinesCents: 0, matches: true },
        issues: [`Archivo de workspace no encontrado en ${file}.`],
        warnings: []
      };
    }
    throw error;
  }

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (parseError) {
    return {
      file,
      schemaVersion: null,
      counts: {},
      projectBudget: { projectCents: 0, lineCents: 0, matches: true },
      quotesBudget: { versionBaseCents: 0, quoteLinesCents: 0, matches: true },
      issues: [`Error de sintaxis JSON en ${file}: ${parseError.message}`],
      warnings: []
    };
  }

  return inspectWorkspaceData(parsed, { file });
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const report = await inspectWorkspaceFile();
  console.log(JSON.stringify(report, null, 2));
  if (report.issues.length) process.exitCode = 1;
}
