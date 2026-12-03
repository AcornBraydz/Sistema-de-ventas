const express = require('express');
const multer = require('multer');
const { parse } = require('csv-parse/sync');
const prisma = require('../lib/prisma');
const { requireAuth, requireAdmin } = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth);

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024 } });

// Catálogos de referencia (claves SAT c_ClaveProdServ / c_ClaveUnidad, códigos postales
// SEPOMEX y bancos SPEI Banxico) importados desde CSV por el administrador. Cada
// importación reemplaza el conjunto previo para mantener la información actualizada.

// Principales códigos de bancos en México (SPEI / Banxico) como respaldo inmediato
// cuando no se haya importado un CSV personalizado.
const DEFAULT_MX_BANKS = {
  '002': { bank: 'Citibanamex (Banco Nacional de México)', branch: 'SPEI México' },
  '012': { bank: 'BBVA México', branch: 'SPEI México' },
  '014': { bank: 'Banco Santander México', branch: 'SPEI México' },
  '021': { bank: 'HSBC México', branch: 'SPEI México' },
  '030': { bank: 'BanBajío (Banco del Bajío)', branch: 'SPEI México' },
  '036': { bank: 'Banco Inbursa', branch: 'SPEI México' },
  '044': { bank: 'Scotiabank Inverlat', branch: 'SPEI México' },
  '058': { bank: 'Banregio', branch: 'SPEI México' },
  '062': { bank: 'Banca Afirme', branch: 'SPEI México' },
  '072': { bank: 'Banorte (Banco Mercantil del Norte)', branch: 'SPEI México' },
  '127': { bank: 'Banco Azteca', branch: 'SPEI México' },
  '137': { bank: 'BanCoppel', branch: 'SPEI México' },
  '166': { bank: 'Banco del Bienestar', branch: 'SPEI México' },
  '646': { bank: 'STP (Sistema de Transferencias y Pagos)', branch: 'SPEI México' },
  '722': { bank: 'Mercado Pago W', branch: 'SPEI México' },
  '638': { bank: 'Nu México', branch: 'SPEI México' },
};

function lowercaseKeys(row) {
  const out = {};
  for (const [k, v] of Object.entries(row)) out[k.trim().toLowerCase()] = typeof v === 'string' ? v.trim() : v;
  return out;
}

function parseCsv(buffer) {
  return parse(buffer, { columns: true, skip_empty_lines: true, trim: true, bom: true }).map(lowercaseKeys);
}

const pick = (row, ...keys) => {
  for (const k of keys) {
    if (row[k] != null && String(row[k]).trim() !== '') return String(row[k]).trim();
  }
  return '';
};

async function chunkedCreateMany(model, rows, keyFn, chunkSize = 200) {
  const deduped = [...new Map(rows.map((r) => [keyFn(r), r])).values()];
  for (let i = 0; i < deduped.length; i += chunkSize) {
    await model.createMany({ data: deduped.slice(i, i + chunkSize) });
  }
  return deduped.length;
}

// GET /api/masters/summary — conteo de registros en Datos de referencia
router.get('/summary', async (req, res) => {
  const [hsn, sac, pincodes, ifsc] = await Promise.all([
    prisma.taxCode.count({ where: { type: 'HSN' } }),
    prisma.taxCode.count({ where: { type: 'SAC' } }),
    prisma.pinCode.count(),
    prisma.ifscCode.count(),
  ]);
  res.json({ hsn, sac, pincodes, ifsc });
});

// POST /api/masters/tax-codes/import?type=HSN|SAC|PROD|SERV  (multipart, field "file")
// CSV: code/clave, description/descripcion, taxRate/iva/gstRate (opcional)
router.post('/tax-codes/import', requireAdmin, upload.single('file'), async (req, res) => {
  const rawType = (req.query.type || '').toString().toUpperCase();
  const type = rawType === 'PROD' ? 'HSN' : rawType === 'SERV' || rawType === 'UNIT' ? 'SAC' : rawType;
  if (type !== 'HSN' && type !== 'SAC') return res.status(400).json({ error: 'type debe ser HSN, SAC, PROD o SERV' });
  if (!req.file) return res.status(400).json({ error: 'No se subió ningún archivo' });

  let rows;
  try {
    rows = parseCsv(req.file.buffer);
  } catch (err) {
    return res.status(400).json({ error: `No se pudo leer el CSV: ${err.message}` });
  }

  const data = rows
    .map((r) => {
      const code = pick(r, 'code', 'clave', 'claveprodserv', 'clave_prod_serv', 'claveunidad');
      if (!code) return null;
      const desc = pick(r, 'description', 'descripcion', 'descripción', 'nombre');
      const rateRaw = pick(r, 'gstrate', 'taxrate', 'iva', 'tasa');
      return {
        type,
        code,
        description: desc,
        gstRate: rateRaw && Number.isFinite(Number(rateRaw)) ? Number(rateRaw) : null,
      };
    })
    .filter(Boolean);
  if (data.length === 0) return res.status(400).json({ error: 'No se encontraron filas válidas (se esperaba la columna "code" o "clave")' });

  await prisma.taxCode.deleteMany({ where: { type } });
  const imported = await chunkedCreateMany(prisma.taxCode, data, (r) => `${r.type}:${r.code}`);
  res.json({ imported, type });
});

// GET /api/masters/tax-codes/search?q=&type=HSN|SAC — autocompletado ClaveProdServ SAT
router.get('/tax-codes/search', async (req, res) => {
  const q = (req.query.q || '').toString().trim();
  const rawType = (req.query.type || '').toString().toUpperCase();
  const type = rawType === 'PROD' ? 'HSN' : rawType === 'SERV' || rawType === 'UNIT' ? 'SAC' : rawType;
  if (!q) return res.json([]);
  const results = await prisma.taxCode.findMany({
    where: {
      ...(type ? { type } : {}),
      OR: [{ code: { startsWith: q } }, { description: { contains: q } }],
    },
    take: 20,
    orderBy: { code: 'asc' },
  });
  res.json(results);
});

// POST /api/masters/pincodes/import — Códigos Postales México (SEPOMEX)
// CSV: cp/codigo_postal/d_codigo/pincode, colonia/asentamiento/d_asenta/area, municipio/alcaldia/ciudad/d_mnpio/district, estado/d_estado/state
router.post('/pincodes/import', requireAdmin, upload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No se subió ningún archivo' });

  let rows;
  try {
    rows = parseCsv(req.file.buffer);
  } catch (err) {
    return res.status(400).json({ error: `No se pudo leer el CSV: ${err.message}` });
  }

  const data = rows
    .map((r) => {
      const pincode = pick(r, 'pincode', 'cp', 'codigo_postal', 'código_postal', 'd_codigo');
      if (!pincode) return null;
      return {
        pincode: pincode.padStart(5, '0'),
        area: pick(r, 'area', 'colonia', 'asentamiento', 'd_asenta') || null,
        district: pick(r, 'district', 'municipio', 'alcaldia', 'alcaldía', 'ciudad', 'd_mnpio', 'd_ciudad') || null,
        state: pick(r, 'state', 'estado', 'entidad', 'd_estado') || null,
      };
    })
    .filter(Boolean);
  if (data.length === 0) return res.status(400).json({ error: 'No se encontraron filas válidas (se esperaba la columna "cp" o "pincode")' });

  await prisma.pinCode.deleteMany({});
  const imported = await chunkedCreateMany(prisma.pinCode, data, (r) => r.pincode);
  res.json({ imported });
});

async function lookupPostal(req, res) {
  const code = String(req.params.pincode || req.params.cp || '').trim();
  const record = await prisma.pinCode.findUnique({ where: { pincode: code } });
  if (!record) return res.status(404).json({ error: 'Código postal no encontrado' });
  res.json(record);
}

// GET /api/masters/pincodes/:pincode & /api/masters/cp/:cp — autocompletado por C.P.
router.get('/pincodes/:pincode', lookupPostal);
router.get('/cp/:cp', lookupPostal);

// POST /api/masters/ifsc/import — Catálogo de Bancos SPEI / Banxico
// CSV: clave/codigo/code/ifsc, banco/bank, razon_social/branch, direccion/address, municipio/district, estado/state
router.post('/ifsc/import', requireAdmin, upload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No se subió ningún archivo' });

  let rows;
  try {
    rows = parseCsv(req.file.buffer);
  } catch (err) {
    return res.status(400).json({ error: `No se pudo leer el CSV: ${err.message}` });
  }

  const data = rows
    .map((r) => {
      const code = pick(r, 'ifsc', 'clave', 'codigo', 'código', 'code').toUpperCase();
      if (!code) return null;
      return {
        ifsc: code,
        bank: pick(r, 'bank', 'banco', 'nombre') || null,
        branch: pick(r, 'branch', 'razon_social', 'razón_social', 'sucursal') || null,
        address: pick(r, 'address', 'direccion', 'dirección') || null,
        district: pick(r, 'district', 'ciudad', 'municipio') || null,
        state: pick(r, 'state', 'estado') || null,
      };
    })
    .filter(Boolean);
  if (data.length === 0) return res.status(400).json({ error: 'No se encontraron filas válidas (se esperaba la columna "clave" o "codigo")' });

  await prisma.ifscCode.deleteMany({});
  const imported = await chunkedCreateMany(prisma.ifscCode, data, (r) => r.ifsc);
  res.json({ imported });
});

async function lookupBank(req, res) {
  const code = String(req.params.code || '').trim().toUpperCase();
  const record = await prisma.ifscCode.findUnique({ where: { ifsc: code } });
  if (record) return res.json(record);
  const builtin = DEFAULT_MX_BANKS[code];
  if (builtin) {
    return res.json({ ifsc: code, bank: builtin.bank, branch: builtin.branch, address: null, district: null, state: 'México' });
  }
  return res.status(404).json({ error: 'Banco o clave SPEI no encontrada' });
}

// GET /api/masters/ifsc/:code & /api/masters/bancos/:code
router.get('/ifsc/:code', lookupBank);
router.get('/bancos/:code', lookupBank);

module.exports = router;
