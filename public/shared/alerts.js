import { normalizeSearch } from './text.js';

const DAY_MS = 86_400_000;
export const TASK_ALERT_DAYS = Object.freeze({ Baja: 3, Media: 5, Alta: 7 });
export const PROJECT_ALERT_DAYS = 7;

const FINAL_WORDS = new Set([
  'completado', 'completada', 'finalizado', 'finalizada', 'cancelado', 'cancelada'
]);

export function isFinishedStatus(status) {
  return FINAL_WORDS.has(normalizeSearch(status));
}

export function daysUntilDate(value, now = new Date()) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(String(value))) return null;
  const [year, month, day] = String(value).split('-').map(Number);
  const target = Date.UTC(year, month - 1, day);
  const reference = new Date(now);
  const today = Date.UTC(reference.getFullYear(), reference.getMonth(), reference.getDate());
  return Math.round((target - today) / DAY_MS);
}

function clientName(workspace, clientId) {
  return workspace.clients?.find((client) => client.id === clientId)?.name || '';
}

function projectName(workspace, projectId) {
  return workspace.projects?.find((project) => project.id === projectId)?.name || '';
}

export function notificationKeyForTask(task) {
  const threshold = TASK_ALERT_DAYS[task.priority] ?? TASK_ALERT_DAYS.Media;
  return `task:${task.id}:${task.dueDate}:${task.priority}:${threshold}`;
}

export function notificationKeyForProject(project) {
  return `project:${project.id}:${project.dueDate}:${PROJECT_ALERT_DAYS}`;
}

export function deriveDueAlerts(workspace, now = new Date()) {
  const alerts = [];
  for (const task of workspace.tasks || []) {
    if (!task.dueDate || isFinishedStatus(task.status)) continue;
    const threshold = TASK_ALERT_DAYS[task.priority] ?? TASK_ALERT_DAYS.Media;
    const daysRemaining = daysUntilDate(task.dueDate, now);
    if (daysRemaining === null || daysRemaining > threshold) continue;
    alerts.push({
      kind: 'task',
      id: task.id,
      key: notificationKeyForTask(task),
      name: task.title,
      dueDate: task.dueDate,
      daysRemaining,
      threshold,
      priority: task.priority || 'Media',
      clientName: clientName(workspace, task.clientId),
      projectName: projectName(workspace, task.projectId),
      href: `/tareas?ficha=${encodeURIComponent(task.id)}`
    });
  }
  for (const project of workspace.projects || []) {
    if (!project.dueDate || isFinishedStatus(project.status)) continue;
    const daysRemaining = daysUntilDate(project.dueDate, now);
    if (daysRemaining === null || daysRemaining > PROJECT_ALERT_DAYS) continue;
    alerts.push({
      kind: 'project',
      id: project.id,
      key: notificationKeyForProject(project),
      name: project.name,
      dueDate: project.dueDate,
      daysRemaining,
      threshold: PROJECT_ALERT_DAYS,
      priority: null,
      clientName: clientName(workspace, project.clientId),
      projectName: project.name,
      href: `/proyectos?ficha=${encodeURIComponent(project.id)}`
    });
  }
  const unique = new Map(alerts.map((alert) => [alert.key, alert]));
  return [...unique.values()].sort((left, right) => {
    const dateOrder = String(left.dueDate).localeCompare(String(right.dueDate));
    if (dateOrder) return dateOrder;
    return left.name.localeCompare(right.name, 'es');
  });
}

export function decorateAlertsWithState(alerts, notificationStates = [], options = {}) {
  const states = new Map(notificationStates.map((state) => [state.notificationKey, state]));
  const decorated = alerts.map((alert) => {
    const state = states.get(alert.key);
    return {
      ...alert,
      seenAt: state?.seenAt || null,
      readAt: state?.readAt || null,
      dismissedAt: state?.dismissedAt || null
    };
  });
  return options.includeDismissed ? decorated : decorated.filter((alert) => !alert.dismissedAt);
}
