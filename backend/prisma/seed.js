const prisma = require('../src/lib/prisma');
const { randomBytes } = require('node:crypto');
const { encrypt } = require('../src/lib/secretBox');

const categories = {
  'Dulces y frutales': ['Caramelo', 'Chicle', 'Arcoíris', 'Fresas con Crema', 'Algodón de Azúcar', 'Manzana Verde con Chile'],
  Gourmet: ['Mix Chicago', 'Oreo', 'Mazapán', 'Chocolate'],
  Saladas: ['Mantequilla', 'Queso Cheddar', 'Jalapeño'],
  Picositas: ['Tajín', 'Fuego', 'Salsas Negras', 'Chamoy con Miguelito'],
};
const sizes = [
  ['CH', 'Chica', 35],
  ['ME', 'Mediana', 55],
  ['GR', 'Grande', 75],
  ['CU', 'Cubeta', 115],
];
const slug = (name) => name.normalize('NFD').replace(/\p{M}/gu, '').toUpperCase().replace(/[^A-Z0-9]+/g, '-');

async function main() {
  const products = Object.entries(categories).flatMap(([category, flavors]) =>
    flavors.flatMap((flavor) => sizes.map(([code, size, price]) => ({
      sku: `PAL-${slug(flavor)}-${code}`, category, name: `${flavor} · ${size}`, price,
    })))
  );
  for (const [code, name, price] of [
    ['30', '30 bolsas de 50 g', 450],
    ['50', '50 bolsas de 50 g', 700],
    ['100', '100 bolsas de 50 g', 1300],
    ['1KG', 'Bolsa de 1 kg', 225],
  ]) {
    products.push({ sku: `PAL-MAYOREO-${code}`, category: 'Mayoreo', name, price });
  }

  await prisma.$transaction(async (tx) => {
    for (const [code, name] of [['CENTRO', 'Sucursal Centro'], ['PLAZA', 'Sucursal Plaza']]) {
      await tx.branch.upsert({
        where: { code },
        update: {},
        create: { code, name, secretEnc: encrypt(randomBytes(32).toString('hex')) },
      });
    }
    for (const { sku, category, name, price } of products) {
      await tx.product.upsert({
        where: { sku },
        update: {},
        create: {
          sku, barcode: sku, name, category, hsn: '50192100', unit: 'PCS',
          sellingPrice: price, purchasePrice: 0,
        },
      });
    }
  });
  console.log(`Catálogo de demostración preparado (${products.length} SKU). Registra costos y existencias antes de vender.`);
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
}).finally(() => prisma.$disconnect());
