import { cleanText } from './text.js';

export function projectLinkedResourceCounts(workspace, projectId) {
  if (!workspace || !projectId) {
    return { tasks: 0, documents: 0, quotes: 0, total: 0 };
  }
  const tasks = (workspace.tasks || []).filter((task) => task.projectId === projectId).length;
  const documents = (workspace.documents || []).filter((document) => document.projectId === projectId).length;
  const quotes = (workspace.quotes || []).filter((quote) => quote.projectId === projectId).length;
  return {
    tasks,
    documents,
    quotes,
    total: tasks + documents + quotes
  };
}

export function formatLinkedResourceCounts(counts) {
  if (!counts) return '';
  const parts = [];
  if (counts.tasks) parts.push(`${counts.tasks} ${counts.tasks === 1 ? 'tarea' : 'tareas'}`);
  if (counts.documents) parts.push(`${counts.documents} ${counts.documents === 1 ? 'documento' : 'documentos'}`);
  if (counts.quotes) parts.push(`${counts.quotes} ${counts.quotes === 1 ? 'presupuesto' : 'presupuestos'}`);
  return parts.join(', ');
}

export function projectClientLockState(workspace, project) {
  if (!project?.id) {
    return {
      locked: false,
      counts: { tasks: 0, documents: 0, quotes: 0, total: 0 },
      reason: ''
    };
  }
  const counts = projectLinkedResourceCounts(workspace, project.id);
  if (!counts.total) {
    return { locked: false, counts, reason: '' };
  }
  const summary = formatLinkedResourceCounts(counts);
  return {
    locked: true,
    counts,
    reason: `No se puede cambiar el cliente porque este proyecto tiene recursos vinculados (${summary}).`
  };
}

export function buildProjectSubmitPayload({ existing = null, formValues = {}, lines = [] } = {}) {
  const resolvedClientId = cleanText(formValues.clientId) || cleanText(existing?.clientId);
  return {
    ...(existing ? { id: existing.id } : {}),
    clientId: resolvedClientId,
    name: formValues.name,
    status: formValues.status,
    dueDate: formValues.dueDate,
    progress: Number(formValues.progress),
    budgetLines: lines.map((line) => ({
      id: line.id,
      catalogItemId: line.catalogItemId,
      lineType: line.lineType,
      name: line.name,
      description: line.description,
      basePriceCents: line.basePriceCents,
      agreedPriceCents: Math.round(Number(line.agreedPriceCents)),
      billingPeriod: line.billingPeriod
    }))
  };
}

export function formatProjectPatchError(error) {
  const message = cleanText(error?.message);
  if (error?.status === 409) {
    const base = message || 'No se puede cambiar el cliente de este proyecto porque tiene recursos vinculados.';
    const summary = formatLinkedResourceCounts(error?.details);
    if (summary && !base.includes(summary)) {
      return `${base} (${summary}).`;
    }
    return base;
  }
  return message || 'No se pudo guardar el proyecto.';
}
