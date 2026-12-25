/**
 * Catálogo público único de Hortelano Digital.
 * Prioridad de fuentes: Dossier_Comercial_2026_v3_Actualizado.docx.
 * Oferta_y_Viabilidad_2026.docx y el manual de servicios solo amplían alcance.
 * Los importes son precios públicos sin impuestos. Los campos basePriceCents
 * reflejan el precio exacto o el mínimo publicado cuando la fuente dice
 * «desde» o presenta un intervalo. La etiqueta pública conserva ese matiz.
 */
export const CATALOG_VERSION = '2026-08-30';

export const CATALOG_CATEGORIES = Object.freeze([
  { id: 'packs-generales', label: 'Packs generales', order: 10 },
  { id: 'packs-sectoriales', label: 'Packs especializados', order: 20 },
  { id: 'diagnostico', label: 'Diagnóstico', order: 30 },
  { id: 'recurrentes', label: 'Servicios recurrentes', order: 40 },
  { id: 'creativos', label: 'Cultivamos tu marca', order: 50 },
  { id: 'extras', label: 'Extras', order: 60 }
]);

const item = (value) => Object.freeze(value);

export const SERVICE_CATALOG = Object.freeze([
  item({
    id: 'pack-whatsapp-listo', categoryId: 'packs-generales', type: 'pack',
    name: 'WhatsApp listo', description: 'Perfil de WhatsApp Business, datos, mensajes, etiquetas, catálogo básico, enlace directo, QR y explicación de uso.',
    basePriceCents: 9900, priceLabel: '99 €', pricingMode: 'fixed', billingPeriod: null
  }),
  item({
    id: 'pack-que-te-encuentren', categoryId: 'packs-generales', type: 'pack',
    name: 'Que te encuentren', description: 'Chequeo digital express, Google Business Profile, datos e imágenes, WhatsApp básico y QR de contacto y reseñas.',
    basePriceCents: 19900, priceLabel: '199 €', pricingMode: 'fixed', billingPeriod: null
  }),
  item({
    id: 'pack-tu-web', categoryId: 'packs-generales', type: 'pack',
    name: 'Tu web', description: 'Web sencilla de hasta cinco secciones equivalentes, contacto, mapa, SEO local básico, dominio, hosting y una ronda global de cambios.',
    basePriceCents: 44900, priceLabel: '449 €', pricingMode: 'fixed', billingPeriod: null
  }),
  item({
    id: 'pack-dejamelo-preparado', categoryId: 'packs-generales', type: 'pack',
    name: 'Déjamelo preparado', description: 'Presencia digital básica de principio a fin: Google, WhatsApp, web, correo inicial, QR, conexiones y entrega de accesos.',
    basePriceCents: 69900, priceLabel: '699 €', pricingMode: 'fixed', billingPeriod: null
  }),

  item({ id: 'sector-alojamiento-visible', categoryId: 'packs-sectoriales', type: 'pack-sectorial', name: 'Alojamientos · Visible', description: 'Google, WhatsApp, reseñas, enlaces de reserva, fotos, QR y revisión de presencia online.', basePriceCents: 29900, priceLabel: '299 €', pricingMode: 'fixed', billingPeriod: null }),
  item({ id: 'sector-alojamiento-completo', categoryId: 'packs-sectoriales', type: 'pack-sectorial', name: 'Alojamientos · Completo', description: 'Alojamiento Visible más web, alojamientos, galería, servicios, mapa, reservas, correo, SEO local y “Qué hacer cerca”.', basePriceCents: 74900, priceLabel: '749 €', pricingMode: 'fixed', billingPeriod: null }),
  item({ id: 'sector-restaurante-visible', categoryId: 'packs-sectoriales', type: 'pack-sectorial', name: 'Restaurantes · Visible', description: 'Google, horarios, WhatsApp, carta digital sencilla, QR de carta y reseñas, fotografías y enlaces.', basePriceCents: 29900, priceLabel: '299 €', pricingMode: 'fixed', billingPeriod: null }),
  item({ id: 'sector-restaurante-completo', categoryId: 'packs-sectoriales', type: 'pack-sectorial', name: 'Restaurantes · Completo', description: 'Restaurante Visible más web, carta o menús, reservas externas o por WhatsApp, mapa, correo y SEO local.', basePriceCents: 64900, priceLabel: '649 €', pricingMode: 'fixed', billingPeriod: null }),
  item({ id: 'sector-productor-visible', categoryId: 'packs-sectoriales', type: 'pack-sectorial', name: 'Artesanos y productores · Visible', description: 'Google, WhatsApp, catálogo de hasta diez productos, historia breve, QR, redes y ubicación.', basePriceCents: 29900, priceLabel: '299 €', pricingMode: 'fixed', billingPeriod: null }),
  item({ id: 'sector-productor-digital', categoryId: 'packs-sectoriales', type: 'pack-sectorial', name: 'Artesanos y productores · Digital', description: 'Productor Visible más web, hasta quince productos, historia y proceso, galería, pedidos por WhatsApp, correo y SEO local.', basePriceCents: 59900, priceLabel: '599 €', pricingMode: 'fixed', billingPeriod: null }),
  item({ id: 'sector-profesional-visible', categoryId: 'packs-sectoriales', type: 'pack-sectorial', name: 'Profesionales y oficios · Visible', description: 'Google, WhatsApp, servicios, zona de trabajo, horarios, reseñas, QR y fotografías aportadas.', basePriceCents: 24900, priceLabel: '249 €', pricingMode: 'fixed', billingPeriod: null }),
  item({ id: 'sector-profesional-completo', categoryId: 'packs-sectoriales', type: 'pack-sectorial', name: 'Profesionales y oficios · Completo', description: 'Profesional Visible más web, servicios, zona de cobertura, formulario, correo y SEO local.', basePriceCents: 54900, priceLabel: '549 €', pricingMode: 'fixed', billingPeriod: null }),
  item({ id: 'sector-experiencia-visible', categoryId: 'packs-sectoriales', type: 'pack-sectorial', name: 'Experiencias y turismo activo · Visible', description: 'Google, WhatsApp, descripción, fotos, horarios, punto de encuentro, QR y solicitud de reserva.', basePriceCents: 29900, priceLabel: '299 €', pricingMode: 'fixed', billingPeriod: null }),
  item({ id: 'sector-experiencia-completa', categoryId: 'packs-sectoriales', type: 'pack-sectorial', name: 'Experiencias y turismo activo · Completo', description: 'Experiencia Visible más web, duración y precios, reservas externas, preguntas frecuentes, ubicación y SEO local.', basePriceCents: 64900, priceLabel: '649 €', pricingMode: 'fixed', billingPeriod: null }),
  item({ id: 'sector-comercio-visible', categoryId: 'packs-sectoriales', type: 'pack-sectorial', name: 'Comercio local · Visible', description: 'Google, WhatsApp, catálogo básico, productos destacados, horarios, QR y reseñas.', basePriceCents: 29900, priceLabel: '299 €', pricingMode: 'fixed', billingPeriod: null }),
  item({ id: 'sector-comercio-completo', categoryId: 'packs-sectoriales', type: 'pack-sectorial', name: 'Comercio local · Completo', description: 'Comercio Visible más web, categorías, hasta quince productos, pedidos por WhatsApp, ubicación, correo y SEO local.', basePriceCents: 59900, priceLabel: '599 €', pricingMode: 'fixed', billingPeriod: null }),

  item({ id: 'diagnostico-chequeo-express', categoryId: 'diagnostico', type: 'diagnostico', name: 'Chequeo digital express', description: 'Revisión breve con semáforo de situación y tres prioridades.', basePriceCents: 0, priceLabel: 'Gratis', pricingMode: 'fixed', billingPeriod: null }),
  item({ id: 'diagnostico-completo', categoryId: 'diagnostico', type: 'diagnostico', name: 'Diagnóstico digital completo', description: 'Análisis de 60–90 minutos e informe breve con prioridades.', basePriceCents: 7900, priceLabel: '79 €', pricingMode: 'fixed', billingPeriod: null }),

  item({ id: 'recurrente-seguimos-contigo', categoryId: 'recurrentes', type: 'recurrente', name: 'Seguimos contigo', description: 'Mantenimiento, copias, actualizaciones y hasta 30 minutos de pequeños cambios al mes.', basePriceCents: 3900, priceLabel: '39 €/mes', pricingMode: 'fixed', billingPeriod: 'mes' }),
  item({ id: 'recurrente-seguimos-cuidandolo', categoryId: 'recurrentes', type: 'recurrente', name: 'Seguimos cuidándolo', description: 'Hasta 60 minutos al mes y cambios sencillos de web, Google, carta, productos, horarios o fotos.', basePriceCents: 6900, priceLabel: '69 €/mes', pricingMode: 'fixed', billingPeriod: 'mes' }),
  item({ id: 'recurrente-lo-cultivamos-contigo', categoryId: 'recurrentes', type: 'recurrente', name: 'Lo cultivamos contigo', description: 'Hasta 120 minutos al mes, cambios estacionales, promociones, productos y soporte prioritario.', basePriceCents: 11900, priceLabel: '119 €/mes', pricingMode: 'fixed', billingPeriod: 'mes' }),

  item({ id: 'creativo-semilla', categoryId: 'creativos', type: 'creativo', name: 'Semilla', description: 'Logo sencillo y versiones esenciales.', basePriceCents: 14900, priceLabel: '149 €', pricingMode: 'fixed', billingPeriod: null }),
  item({ id: 'creativo-brote', categoryId: 'creativos', type: 'creativo', name: 'Brote', description: 'Logo, paleta, tipografías y mini guía visual.', basePriceCents: 29900, priceLabel: '299 €', pricingMode: 'fixed', billingPeriod: null }),
  item({ id: 'creativo-huerto', categoryId: 'creativos', type: 'creativo', name: 'Huerto', description: 'Identidad más completa y aplicaciones básicas.', basePriceCents: 54900, priceLabel: 'desde 549 €', pricingMode: 'from', billingPeriod: null }),
  item({ id: 'creativo-web-autor', categoryId: 'creativos', type: 'creativo', name: 'Web de autor', description: 'Diseño web visualmente personalizado y con mayor trabajo creativo.', basePriceCents: 89900, priceLabel: 'desde 899 €', pricingMode: 'from', billingPeriod: null }),

  item({ id: 'extra-seccion-web', categoryId: 'extras', type: 'extra', name: 'Sección/página web adicional', description: 'Contenido simple aportado por el cliente.', basePriceCents: 5000, priceLabel: '50 €', pricingMode: 'fixed', billingPeriod: null }),
  item({ id: 'extra-segundo-idioma', categoryId: 'extras', type: 'extra', name: 'Segundo idioma', description: 'Traducción profesional externa, si aplica, aparte.', basePriceCents: 15000, priceLabel: 'desde 150 €', pricingMode: 'from', billingPeriod: null }),
  item({ id: 'extra-diez-productos', categoryId: 'extras', type: 'extra', name: '10 productos adicionales', description: 'Carga adicional sobre el catálogo incluido.', basePriceCents: 6000, priceLabel: '60 €', pricingMode: 'fixed', billingPeriod: null }),
  item({ id: 'extra-carta-menu-qr', categoryId: 'extras', type: 'extra', name: 'Carta/menú QR independiente', description: 'Precio según formato y edición.', basePriceCents: 8000, priceLabel: '80–150 €', pricingMode: 'range', maxPriceCents: 15000, billingPeriod: null }),
  item({ id: 'extra-correo-adicional', categoryId: 'extras', type: 'extra', name: 'Correo adicional', description: 'Configuración básica de una cuenta adicional.', basePriceCents: 3000, priceLabel: '30 €/cuenta', pricingMode: 'fixed', billingPeriod: 'cuenta' }),
  item({ id: 'extra-migracion-web-dominio', categoryId: 'extras', type: 'extra', name: 'Migración web o dominio', description: 'Precio según accesos y complejidad.', basePriceCents: 8000, priceLabel: 'desde 80 €', pricingMode: 'from', billingPeriod: null }),
  item({ id: 'extra-integracion-reservas', categoryId: 'extras', type: 'extra', name: 'Integración sistema de reservas', description: 'Integración de un sistema externo; no incluye desarrollo propio.', basePriceCents: 12000, priceLabel: 'desde 120 €', pricingMode: 'from', billingPeriod: null }),
  item({ id: 'extra-tienda-online', categoryId: 'extras', type: 'extra', name: 'Tienda online', description: 'Presupuesto específico según alcance.', basePriceCents: 45000, priceLabel: 'desde 450 €', pricingMode: 'from', billingPeriod: null }),
  item({ id: 'extra-redaccion', categoryId: 'extras', type: 'extra', name: 'Redacción adicional', description: 'Precio según extensión.', basePriceCents: 6000, priceLabel: 'desde 60 €', pricingMode: 'from', billingPeriod: null }),
  item({ id: 'extra-fotografia', categoryId: 'extras', type: 'extra', name: 'Fotografía', description: 'Servicio propio o mediante colaborador externo, sujeto a presupuesto.', basePriceCents: null, priceLabel: 'presupuesto', pricingMode: 'quote', billingPeriod: null }),
  item({ id: 'extra-cartel-folleto-tarjeta', categoryId: 'extras', type: 'extra', name: 'Cartel / folleto / tarjeta', description: 'Precio según pieza y revisiones.', basePriceCents: 6000, priceLabel: 'desde 60 €', pricingMode: 'from', billingPeriod: null }),
  item({ id: 'extra-rescate-digital', categoryId: 'extras', type: 'extra', name: 'Rescate digital', description: 'Recuperación y orden de web, dominio, Google, correo o accesos según diagnóstico.', basePriceCents: 14900, priceLabel: '149–299 €', pricingMode: 'range', maxPriceCents: 29900, billingPeriod: null })
]);

export const CATALOG_BY_ID = new Map(SERVICE_CATALOG.map((entry) => [entry.id, entry]));

export function catalogGroups() {
  return CATALOG_CATEGORIES.map((category) => ({
    ...category,
    items: SERVICE_CATALOG.filter((entry) => entry.categoryId === category.id)
  }));
}

export function catalogItemById(id) {
  return CATALOG_BY_ID.get(id) ?? null;
}
