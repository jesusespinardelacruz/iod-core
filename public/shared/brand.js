export const BRAND = Object.freeze({
  name: 'IOD CORE',
  productName: 'IOD CORE',
  subtitle: 'Management Platform',
  tagline: 'Management Platform',
  assets: Object.freeze({
    logoLight: '/assets/iod-mng.png',
    logoDark: '/assets/iod-mng-black.png',
    markLight: '/assets/iod-logo-white.png?v=2',
    markDark: '/assets/iod-logo.png?v=2'
  }),
  colors: Object.freeze({
    // Paleta principal IOD CORE
    graphite: '#202124',
    charcoal: '#303236',
    offWhite: '#F7F6F3',
    pureWhite: '#FFFFFF',
    softGrey: '#E3E2DE',
    mutedGrey: '#74777C',
    terracotta: '#C17154',
    deepTerracotta: '#A65339',
    // Alias compatibles para estilos estructurales y módulos existentes
    forest: '#202124',
    forestDark: '#303236',
    ink: '#202124',
    cream: '#F7F6F3',
    sprout: '#C17154',
    ochre: '#C17154',
    white: '#FFFFFF',
    border: '#E3E2DE',
    muted: '#5E6166',
    // Colores semánticos independientes
    danger: '#B42318',
    dangerSurface: '#FDECEA',
    warning: '#8A5A00',
    warningSurface: '#FFF4CC',
    success: '#1F6B42',
    successSurface: '#E8F5EC',
    info: '#285E8E',
    infoSurface: '#EAF3FB'
  }),
  fonts: Object.freeze({
    heading: 'Manrope, "Segoe UI", Tahoma, Arial, sans-serif',
    body: 'Manrope, Arial, Aptos, Calibri, sans-serif'
  }),
  chartPalette: Object.freeze([
    '#C17154', '#202124', '#5E6166', '#A65339',
    '#4F6D7A', '#7A7D75', '#8C7A6B', '#303236'
  ]),
  areaEmojis: Object.freeze({
    inicio: '🏠',
    clientes: '👥',
    proyectos: '💼',
    tareas: '✅',
    documentacion: '📁',
    administracion: '⚙️'
  })
});

export const BUSINESS_TYPES = Object.freeze([
  'Hostelería',
  'Turismo',
  'Tienda Local',
  'Negocio Local'
]);

export const CLIENT_STATUSES = Object.freeze([
  'Activo',
  'Seguimiento',
  'Pausado',
  'Inactivo'
]);

export const PROJECT_STATUSES = Object.freeze([
  'Planificado',
  'En curso',
  'Pausado',
  'Completado',
  'Cancelado'
]);

export const TASK_PRIORITIES = Object.freeze(['Alta', 'Media', 'Baja']);
export const TASK_STATUSES = Object.freeze(['Activa', 'En curso', 'Completada', 'Cancelada']);
