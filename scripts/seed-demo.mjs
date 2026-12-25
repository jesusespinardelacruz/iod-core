import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { emptyWorkspace, normalizeWorkspace } from '../src/server/workspace.js';
import { createIssuedIssuerSnapshot } from '../src/shared/issuer.js';
import { calculateQuoteVersionTotals } from '../src/shared/quotes.js';
import { generateQuotePdfBuffer } from '../src/server/quote-pdf.js';
import { inspectWorkspaceData } from './check-data.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DATA_FILE = resolve(process.env.DATA_FILE || join(ROOT, 'data', 'workspace.json'));
const DOCUMENT_DIR = resolve(process.env.DOCUMENT_DIR || join(ROOT, 'storage', 'documents'));
const FORCE = process.argv.includes('--force');

function isoDaysFromNow(offsetDays) {
  const date = new Date();
  date.setUTCHours(12, 0, 0, 0);
  date.setUTCDate(date.getUTCDate() + offsetDays);
  return date.toISOString().slice(0, 10);
}

async function exists(path) {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function main() {
  if (!FORCE && await exists(DATA_FILE)) {
    console.error(`Ya existe ${DATA_FILE}. Para evitar sobrescribir datos, el seed se detiene.`);
    console.error('Usa --force únicamente si deseas regenerar los datos ficticios de demostración.');
    process.exit(1);
  }

  const now = new Date().toISOString();
  const issuerProfile = {
    personalName: 'Laura Méndez Demo',
    companyName: 'Estudio Norte Demo',
    legalName: 'Estudio Norte Demo S.L. (Ficticia)',
    taxId: 'DEMO-B00000000',
    address: 'Avenida de Ejemplo 12, 2º A',
    postalCode: '28001',
    localityName: 'Madrid',
    province: 'Madrid',
    country: 'España',
    email: 'contacto@example.test',
    phone: '+34 600 000 000',
    website: 'https://example.test',
    logo: null,
    updatedAt: now
  };

  const issuedIssuerSnapshot = createIssuedIssuerSnapshot(issuerProfile, null, now);

  const clients = [
    {
      id: 'cli_demo_001',
      ownerId: 'local-owner',
      name: 'Café Mirador Demo',
      type: 'Hostelería',
      status: 'Activo',
      taxId: 'DEMO-B00000001',
      address: 'Plaza Ficticia 4',
      postalCode: '21001',
      localityId: '21041',
      localityName: 'Huelva',
      provinceCode: '21',
      province: 'Huelva',
      city: 'Huelva',
      contact: 'Carlos Demo',
      email: 'carlos@example.test',
      phone: '600000001',
      interest: 'Presencia web y reservas',
      notes: 'Cliente ficticio generado para demostración local.',
      nextAction: 'Revisar propuesta de carta digital',
      nextActionDate: isoDaysFromNow(4),
      createdAt: now
    },
    {
      id: 'cli_demo_002',
      ownerId: 'local-owner',
      name: 'Alojamientos Sierra Demo',
      type: 'Turismo',
      status: 'Propuesta',
      taxId: 'DEMO-B00000002',
      address: 'Calle Sierra 8',
      postalCode: '21200',
      localityId: '21007',
      localityName: 'Aracena',
      provinceCode: '21',
      province: 'Huelva',
      city: 'Aracena',
      contact: 'Marta Demo',
      email: 'marta@example.test',
      phone: '600000002',
      interest: 'SEO local y fotografía',
      notes: 'Datos sintéticos para explorar el CRM.',
      nextAction: 'Confirmar calendario de lanzamiento',
      nextActionDate: isoDaysFromNow(7),
      createdAt: now
    },
    {
      id: 'cli_demo_003',
      ownerId: 'local-owner',
      name: 'Taller Artesano Demo',
      type: 'Tienda Local',
      status: 'Nuevo',
      taxId: 'DEMO-B00000003',
      address: 'Calle Mayor 21',
      postalCode: '41001',
      localityId: '41091',
      localityName: 'Sevilla',
      provinceCode: '41',
      province: 'Sevilla',
      city: 'Sevilla',
      contact: 'Javier Demo',
      email: 'javier@example.test',
      phone: '600000003',
      interest: 'Catálogo online básico',
      notes: 'Registro ficticio de demostración.',
      nextAction: 'Primera llamada de descubrimiento',
      nextActionDate: isoDaysFromNow(2),
      createdAt: now
    }
  ];

  const budgetLines = [
    {
      id: 'bli_demo_001',
      ownerId: 'local-owner',
      projectId: 'pro_demo_001',
      catalogItemId: null,
      lineType: 'servicio',
      name: 'Web corporativa responsive',
      description: 'Diseño y puesta en marcha inicial.',
      basePriceCents: 95000,
      agreedPriceCents: 95000,
      billingPeriod: null,
      sortOrder: 0,
      createdAt: now
    },
    {
      id: 'bli_demo_002',
      ownerId: 'local-owner',
      projectId: 'pro_demo_001',
      catalogItemId: null,
      lineType: 'servicio',
      name: 'Configuración de reservas',
      description: 'Integración de formulario y avisos.',
      basePriceCents: 30000,
      agreedPriceCents: 30000,
      billingPeriod: null,
      sortOrder: 1,
      createdAt: now
    },
    {
      id: 'bli_demo_003',
      ownerId: 'local-owner',
      projectId: 'pro_demo_002',
      catalogItemId: null,
      lineType: 'servicio',
      name: 'Optimización SEO local',
      description: 'Estructura de contenidos y ficha de negocio.',
      basePriceCents: 45000,
      agreedPriceCents: 45000,
      billingPeriod: null,
      sortOrder: 0,
      createdAt: now
    }
  ];

  const projects = [
    {
      id: 'pro_demo_001',
      ownerId: 'local-owner',
      clientId: 'cli_demo_001',
      name: 'Renovación web Café Mirador',
      service: 'Web corporativa responsive, Configuración de reservas',
      status: 'En curso',
      progress: 60,
      budgetCents: 125000,
      dueDate: isoDaysFromNow(14),
      notes: 'Proyecto ficticio activo con documentación adjunta.',
      createdAt: now
    },
    {
      id: 'pro_demo_002',
      ownerId: 'local-owner',
      clientId: 'cli_demo_002',
      name: 'Visibilidad digital Sierra Demo',
      service: 'Optimización SEO local',
      status: 'Planificado',
      progress: 15,
      budgetCents: 45000,
      dueDate: isoDaysFromNow(28),
      notes: 'Proyecto de ejemplo sin documentos aún.',
      createdAt: now
    }
  ];

  const tasks = [
    {
      id: 'tsk_demo_001',
      ownerId: 'local-owner',
      clientId: 'cli_demo_001',
      projectId: 'pro_demo_001',
      title: 'Revisar maquetación móvil',
      priority: 'Alta',
      status: 'Activa',
      dueDate: isoDaysFromNow(-2),
      notes: 'Tarea vencida de ejemplo para mostrar el sistema de avisos y descarte.',
      createdAt: now
    },
    {
      id: 'tsk_demo_002',
      ownerId: 'local-owner',
      clientId: 'cli_demo_001',
      projectId: 'pro_demo_001',
      title: 'Confirmar textos de la carta',
      priority: 'Media',
      status: 'Activa',
      dueDate: isoDaysFromNow(3),
      notes: '',
      createdAt: now
    },
    {
      id: 'tsk_demo_003',
      ownerId: 'local-owner',
      clientId: 'cli_demo_002',
      projectId: 'pro_demo_002',
      title: 'Preparar auditoría de palabras clave',
      priority: 'Baja',
      status: 'Activa',
      dueDate: isoDaysFromNow(10),
      notes: '',
      createdAt: now
    },
    {
      id: 'tsk_demo_004',
      ownerId: 'local-owner',
      clientId: 'cli_demo_003',
      projectId: null,
      title: 'Agendar reunión inicial',
      priority: 'Media',
      status: 'Activa',
      dueDate: isoDaysFromNow(2),
      notes: '',
      createdAt: now
    }
  ];

  const q1Lines = [
    {
      id: 'qlin_demo_001',
      quoteVersionId: 'qver_demo_001',
      catalogItemId: null,
      lineType: 'otro',
      name: 'Web corporativa responsive',
      description: 'Diseño, desarrollo y publicación.',
      quantity: 1,
      baseUnitPriceCents: 95000,
      agreedUnitPriceCents: 95000,
      lineTotalCents: 95000,
      billingPeriod: null,
      sortOrder: 0,
      createdAt: now
    },
    {
      id: 'qlin_demo_002',
      quoteVersionId: 'qver_demo_001',
      catalogItemId: null,
      lineType: 'otro',
      name: 'Configuración de reservas',
      description: 'Formulario y confirmaciones básicas.',
      quantity: 1,
      baseUnitPriceCents: 30000,
      agreedUnitPriceCents: 30000,
      lineTotalCents: 30000,
      billingPeriod: null,
      sortOrder: 1,
      createdAt: now
    }
  ];
  const q1Totals = calculateQuoteVersionTotals(q1Lines, { vatEnabled: true, vatRate: 21, withholdingEnabled: false, withholdingRate: 0 });

  const q2Lines = [
    {
      id: 'qlin_demo_003',
      quoteVersionId: 'qver_demo_002',
      catalogItemId: null,
      lineType: 'otro',
      name: 'Auditoría SEO local',
      description: 'Diagnóstico técnico y plan de mejoras.',
      quantity: 1,
      baseUnitPriceCents: 45000,
      agreedUnitPriceCents: 45000,
      lineTotalCents: 45000,
      billingPeriod: null,
      sortOrder: 0,
      createdAt: now
    }
  ];
  const q2Totals = calculateQuoteVersionTotals(q2Lines, { vatEnabled: true, vatRate: 21, withholdingEnabled: true, withholdingRate: 15 });

  const quote1 = {
    id: 'quo_demo_001',
    number: 'PRE-2026-0001',
    clientId: 'cli_demo_001',
    currentVersion: 1,
    status: 'accepted',
    acceptedVersion: 1,
    projectId: 'pro_demo_001',
    createdAt: now,
    updatedAt: now
  };
  const qver1 = {
    id: 'qver_demo_001',
    quoteId: quote1.id,
    version: 1,
    status: 'accepted',
    issueDate: isoDaysFromNow(-10),
    validUntil: isoDaysFromNow(20),
    issuerSnapshot: issuedIssuerSnapshot,
    clientSnapshot: {
      id: clients[0].id,
      name: clients[0].name,
      type: clients[0].type,
      taxId: clients[0].taxId,
      address: clients[0].address,
      postalCode: clients[0].postalCode,
      localityId: clients[0].localityId,
      localityName: clients[0].localityName,
      provinceCode: clients[0].provinceCode,
      province: clients[0].province,
      contact: clients[0].contact,
      email: clients[0].email,
      phone: clients[0].phone
    },
    vatEnabled: true,
    vatRate: 21,
    withholdingEnabled: false,
    withholdingRate: 0,
    notes: 'Presupuesto ficticio aceptado para demostración.',
    paymentTerms: '50 % al inicio y 50 % a la entrega.',
    paymentMethod: 'Transferencia bancaria',
    ibanSnapshot: '',
    ...q1Totals,
    createdAt: now,
    updatedAt: now,
    emittedAt: now
  };

  const quote2 = {
    id: 'quo_demo_002',
    number: 'PRE-2026-0002',
    clientId: 'cli_demo_002',
    currentVersion: 1,
    status: 'draft',
    acceptedVersion: null,
    projectId: null,
    createdAt: now,
    updatedAt: now
  };
  const qver2 = {
    id: 'qver_demo_002',
    quoteId: quote2.id,
    version: 1,
    status: 'draft',
    issueDate: null,
    validUntil: isoDaysFromNow(30),
    issuerSnapshot: issuedIssuerSnapshot,
    clientSnapshot: {
      id: clients[1].id,
      name: clients[1].name,
      type: clients[1].type,
      taxId: clients[1].taxId,
      address: clients[1].address,
      postalCode: clients[1].postalCode,
      localityId: clients[1].localityId,
      localityName: clients[1].localityName,
      provinceCode: clients[1].provinceCode,
      province: clients[1].province,
      contact: clients[1].contact,
      email: clients[1].email,
      phone: clients[1].phone
    },
    vatEnabled: true,
    vatRate: 21,
    withholdingEnabled: true,
    withholdingRate: 15,
    notes: 'Borrador ficticio editable.',
    paymentTerms: 'Transferencia bancaria a 30 días.',
    paymentMethod: 'Transferencia bancaria',
    ibanSnapshot: '',
    ...q2Totals,
    createdAt: now,
    updatedAt: now,
    emittedAt: null
  };

  // Generar un documento PDF de muestra totalmente ficticio dentro de storage/documents/.
  const samplePdf = await generateQuotePdfBuffer({
    quote: quote1,
    quoteVersion: qver1,
    quoteLines: q1Lines,
    project: projects[0],
    client: clients[0],
    issuerProfile: issuerProfile
  });
  const docId = 'doc_demo_001';
  const docFilename = `${docId}-propuesta-demo-PRE-2026-0001.pdf`;
  await mkdir(DOCUMENT_DIR, { recursive: true });
  await writeFile(join(DOCUMENT_DIR, docFilename), samplePdf);

  const documents = [
    {
      id: docId,
      ownerId: 'local-owner',
      clientId: 'cli_demo_001',
      projectId: 'pro_demo_001',
      name: 'propuesta-demo-PRE-2026-0001.pdf',
      category: 'Presupuesto y propuesta',
      contentType: 'application/pdf',
      size: samplePdf.length,
      storageKey: `documents/${docFilename}`,
      localFilename: docFilename,
      documentDate: isoDaysFromNow(-10),
      externalNumber: null,
      amountCents: null,
      source: 'cliente',
      createdAt: now
    }
  ];

  const workspace = normalizeWorkspace({
    ...emptyWorkspace({ name: 'Estudio Norte Demo', email: 'contacto@example.test' }),
    issuerProfile,
    clients,
    projects,
    tasks,
    documents,
    budgetLines,
    quotes: [quote1, quote2],
    quoteVersions: [qver1, qver2],
    quoteLines: [...q1Lines, ...q2Lines],
    quoteSequences: { '2026': 2 }
  });

  await mkdir(dirname(DATA_FILE), { recursive: true });
  await writeFile(DATA_FILE, JSON.stringify(workspace, null, 2), 'utf8');

  const check = inspectWorkspaceData(workspace, DATA_FILE);
  if (check.issues.length) {
    console.error('El dataset demo contiene incidencias:', check.issues);
    process.exit(1);
  }

  console.log('Datos ficticios de demostración creados en:', DATA_FILE);
  console.log(JSON.stringify(check.counts, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
