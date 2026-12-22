import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

let instance = 0;
async function withCatalog(csv, run) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    assert.equal(url, '/data/vercel-sample.csv');
    return { text: async () => csv };
  };
  try {
    const { localService } = await import(`../src/services/localService.js?catalog-test=${instance++}`);
    await run(localService);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

const header = 'id,name,color,size,storage,selling_price,mrp,features,img1,img2,img3,img4,img5';

test('explicit IDs keep same-name products and their different prices separate', async () => {
  const csv = `${header}\n1,Same product,Black,Default,,278,4155,First details,https://example.test/one.jpg,,,,\n6,Same product,Black,Default,,279,4155,Second details,https://example.test/six.jpg,,,,\n`;
  await withCatalog(csv, async (service) => {
    const products = await service.getProducts({ length: 100 });
    assert.equal(products.recordsTotal, 2);
    assert.equal((await service.getProductById('1')).selling_price, '278');
    assert.equal((await service.getProductById('6')).selling_price, '279');
  });
});

test('new product IDs never inherit another product description or gallery images', async () => {
  const csv = `${header}\n15,First,Default,Free Size,,100,200,First details,https://example.test/first.jpg,https://example.test/extra.jpg,,,\n16,Second,Default,Free Size,,150,250,,https://example.test/second.jpg,,,,\n`;
  await withCatalog(csv, async (service) => {
    const product = await service.getProductById('16');
    assert.equal(product.features, '');
    assert.equal(product.img1, 'https://example.test/second.jpg');
    for (const key of ['img2', 'img3', 'img4', 'img5']) assert.equal(product[key], '');
  });
});

test('continuation variant rows retain supported same-product CSV inheritance', async () => {
  const csv = `${header}\n1,Same name,Black,S,,100,200,First details,https://example.test/first.jpg,,,,\n6,Same name,White,M,,150,250,Second details,https://example.test/second.jpg,,,,\n,-,Red,L,,,,,,,,,\n`;
  await withCatalog(csv, async (service) => {
    const first = await service.getProductById('1');
    const second = await service.getProductById('6');
    assert.equal(first.verients.length, 1);
    assert.equal(second.verients.length, 2);
    assert.equal(second.verients[1].color, 'Red');
    assert.equal(second.verients[1].features, 'Second details');
    assert.equal(second.verients[1].selling_price, '150');
  });
});

test('CSV quotation preserves commas, multiline descriptions and embedded HTML quotes', async () => {
  const csv = `${header}\r\n1,"Cookware, 15 pieces",Default,default,,279,2578,"<p title=""Product details"">First line, details\nSecond line</p>",https://example.test/product.jpg,,,,\r\n`;
  await withCatalog(csv, async (service) => {
    const product = await service.getProductById('1');
    assert.equal(product.name, 'Cookware, 15 pieces');
    assert.equal(product.features, '<p title="Product details">First line, details\nSecond line</p>');
  });
});

test('published CSV exposes all 51 Kitchan records with source IDs and no old dry-fruit listing', async () => {
  const csv = await readFile(new URL('../public/data/vercel-sample.csv', import.meta.url), 'utf8');
  await withCatalog(csv, async (service) => {
    const result = await service.getProducts({ length: 100 });
    const expectedIds = Array.from({ length: 53 }, (_, i) => String(i + 1)).filter((id) => !['27', '48'].includes(id));
    assert.equal(result.recordsTotal, 51);
    assert.deepEqual(result.data.map((product) => product.id), expectedIds);
    assert.ok(result.data.every((product) => product.verients.length === 1));
    assert.ok(result.data.every((product) => Number(product.selling_price) > 0 && Number(product.mrp) >= Number(product.selling_price)));
    assert.ok(result.data.every((product) => !/<script\b|<style\b|javascript:/i.test(product.features)));
    assert.ok(result.data.every((product) => !product.name.includes('Dry Fruits Combo')));
    assert.equal((await service.getProductById('16')).features, '');
    assert.equal((await service.getProductById('43')).img4, '');
    assert.equal((await service.getProductById('43')).img5, '');
    assert.equal((await service.getProductById('1')).selling_price, '278');
    assert.equal((await service.getProductById('6')).selling_price, '279');
    assert.equal((await service.getProductById('53')).selling_price, '228');
    assert.match((await service.getProductById('53')).name, /V-Guard/);
    assert.match((await service.getProductById('1')).features, /About this item/);
  });
});

test('pagination reaches every product and duplicate-name search keeps both records', async () => {
  const csv = await readFile(new URL('../public/data/vercel-sample.csv', import.meta.url), 'utf8');
  await withCatalog(csv, async (service) => {
    const ids = [];
    for (let start = 0; start < 60; start += 10) {
      const page = await service.getProducts({ start, length: 10 });
      ids.push(...page.data.map((product) => product.id));
    }
    assert.equal(ids.length, 51);
    assert.equal(new Set(ids).size, 51);
    const search = await service.getProducts({ search: 'Svachh Nakshatra', length: 100 });
    assert.deepEqual(search.data.map((product) => product.id), ['1', '6']);
  });
});
