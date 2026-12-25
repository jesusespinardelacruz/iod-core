import test from 'node:test';
import assert from 'node:assert/strict';
import { CATALOG_CATEGORIES, SERVICE_CATALOG, catalogGroups, catalogItemById } from '../src/shared/catalog.js';

test('el catálogo maestro conserva nombres y precios públicos del dossier', () => {
  const expected = new Map([
    ['pack-whatsapp-listo', ['WhatsApp listo', 9900, '99 €']],
    ['pack-que-te-encuentren', ['Que te encuentren', 19900, '199 €']],
    ['pack-tu-web', ['Tu web', 44900, '449 €']],
    ['pack-dejamelo-preparado', ['Déjamelo preparado', 69900, '699 €']],
    ['sector-alojamiento-visible', ['Alojamientos · Visible', 29900, '299 €']],
    ['sector-alojamiento-completo', ['Alojamientos · Completo', 74900, '749 €']],
    ['sector-restaurante-visible', ['Restaurantes · Visible', 29900, '299 €']],
    ['sector-restaurante-completo', ['Restaurantes · Completo', 64900, '649 €']],
    ['sector-productor-visible', ['Artesanos y productores · Visible', 29900, '299 €']],
    ['sector-productor-digital', ['Artesanos y productores · Digital', 59900, '599 €']],
    ['sector-profesional-visible', ['Profesionales y oficios · Visible', 24900, '249 €']],
    ['sector-profesional-completo', ['Profesionales y oficios · Completo', 54900, '549 €']],
    ['sector-experiencia-visible', ['Experiencias y turismo activo · Visible', 29900, '299 €']],
    ['sector-experiencia-completa', ['Experiencias y turismo activo · Completo', 64900, '649 €']],
    ['sector-comercio-visible', ['Comercio local · Visible', 29900, '299 €']],
    ['sector-comercio-completo', ['Comercio local · Completo', 59900, '599 €']],
    ['diagnostico-chequeo-express', ['Chequeo digital express', 0, 'Gratis']],
    ['diagnostico-completo', ['Diagnóstico digital completo', 7900, '79 €']],
    ['recurrente-seguimos-contigo', ['Seguimos contigo', 3900, '39 €/mes']],
    ['recurrente-seguimos-cuidandolo', ['Seguimos cuidándolo', 6900, '69 €/mes']],
    ['recurrente-lo-cultivamos-contigo', ['Lo cultivamos contigo', 11900, '119 €/mes']],
    ['creativo-semilla', ['Semilla', 14900, '149 €']],
    ['creativo-brote', ['Brote', 29900, '299 €']],
    ['creativo-huerto', ['Huerto', 54900, 'desde 549 €']],
    ['creativo-web-autor', ['Web de autor', 89900, 'desde 899 €']],
    ['extra-seccion-web', ['Sección/página web adicional', 5000, '50 €']],
    ['extra-segundo-idioma', ['Segundo idioma', 15000, 'desde 150 €']],
    ['extra-diez-productos', ['10 productos adicionales', 6000, '60 €']],
    ['extra-carta-menu-qr', ['Carta/menú QR independiente', 8000, '80–150 €']],
    ['extra-correo-adicional', ['Correo adicional', 3000, '30 €/cuenta']],
    ['extra-migracion-web-dominio', ['Migración web o dominio', 8000, 'desde 80 €']],
    ['extra-integracion-reservas', ['Integración sistema de reservas', 12000, 'desde 120 €']],
    ['extra-tienda-online', ['Tienda online', 45000, 'desde 450 €']],
    ['extra-redaccion', ['Redacción adicional', 6000, 'desde 60 €']],
    ['extra-fotografia', ['Fotografía', null, 'presupuesto']],
    ['extra-cartel-folleto-tarjeta', ['Cartel / folleto / tarjeta', 6000, 'desde 60 €']],
    ['extra-rescate-digital', ['Rescate digital', 14900, '149–299 €']]
  ]);
  assert.equal(SERVICE_CATALOG.length, expected.size);
  assert.equal(new Set(SERVICE_CATALOG.map((entry) => entry.id)).size, SERVICE_CATALOG.length);
  for (const [id, [name, cents, label]] of expected) {
    const entry = catalogItemById(id);
    assert.ok(entry, id);
    assert.equal(entry.name, name, id);
    assert.equal(entry.basePriceCents, cents, id);
    assert.equal(entry.priceLabel, label, id);
  }
});

test('todas las líneas pertenecen a una categoría y los grupos no duplican datos', () => {
  const categoryIds = new Set(CATALOG_CATEGORIES.map((category) => category.id));
  assert.equal(categoryIds.size, CATALOG_CATEGORIES.length);
  for (const entry of SERVICE_CATALOG) assert.ok(categoryIds.has(entry.categoryId), entry.id);
  const grouped = catalogGroups().flatMap((group) => group.items);
  assert.deepEqual(grouped.map((entry) => entry.id).sort(), SERVICE_CATALOG.map((entry) => entry.id).sort());
});
