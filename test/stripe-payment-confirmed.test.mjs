// An order is only paid (shirts minted, sent to Printful) once Stripe says the money is in.
// "checkout.session.completed" alone isn't that: with a delayed payment method (bank debit
// and the like) the customer has finished checkout but the payment can still fail, and
// Stripe says so with payment_status 'unpaid' and a later async_payment_succeeded/failed.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { makeHarness, seedUser } from './helpers/worker-harness.mjs';

const SECRET = 'whsec_test';
const QR = { placement: 'front', size_in: 2, top_in: 13, left_in: 9, area_width_in: 12, area_height_in: 16 };

async function setup() {
  const h = await makeHarness({ PUBLIC_SITE_URL: 'https://shop.inrl.co', STRIPE_WEBHOOK_SECRET: SECRET, PRINTFUL_API_KEY: 'pf_test' });
  seedUser(h, 'buyer1', 'client');
  seedUser(h, 'admin1', 'admin');
  h.exec("insert into targets (id, user_id, name, mind_url, video_url, is_active) values (7, 'admin1', 't', 'https://a/m.mind', 'https://a/v.mp4', 1)");
  h.exec(`insert into products (id, title, slug, price_cents, is_published, ar_target_id, printful_catalog_product_id,
                                printful_variant_map, printful_design_images, printful_qr)
          values (19, 'INRL BETA', 'inrl-beta', 1900, 1, 7, 760, ?, ?, ?)`,
    JSON.stringify({ M: '19397' }), JSON.stringify({ front: 'https://assets.test/front.png' }), JSON.stringify(QR));
  h.exec(`insert into orders (id, user_id, email, first_name, last_name, address, country, state, zip, total_cents,
                              items_json, status, payment_status)
          values ('ord_1', 'buyer1', 'buyer1@test', 'B', 'One', '1 St', 'US', 'CA', '90001', 1900, ?, 'pending_payment', 'unpaid')`,
    JSON.stringify([{ slug: 'inrl-beta', size: 'M', qty: 1 }]));
  h.onFetch((url, opts) => {
    if (url.includes('printful.com') && url.endsWith('/orders') && opts.method === 'POST') return Response.json({ data: { id: 555 } });
    if (url.includes('printful.com') && url.endsWith('/orders/555/confirm')) return Response.json({ data: { id: 555, status: 'pending' } });
    return new Response('{}', { status: 404 });
  });
  const send = (type, object) => {
    const body = JSON.stringify({ type, data: { object: { id: 'cs_1', metadata: { order_id: 'ord_1' }, ...object } } });
    const t = Math.floor(Date.now() / 1000);
    const sig = createHmac('sha256', SECRET).update(`${t}.${body}`).digest('hex');
    return h.callRaw('POST', '/api/webhooks/stripe', body, { 'Stripe-Signature': `t=${t},v1=${sig}` });
  };
  const order = () => h.q("select status, payment_status, printful_order_id from orders where id = 'ord_1'")[0];
  const shirts = () => h.q("select count(*) n from garment_units where order_id = 'ord_1'")[0].n;
  const sentToPrintful = () => h.outside.filter(c => c.url.includes('printful.com') && c.url.endsWith('/orders')).length;
  return { h, send, order, shirts, sentToPrintful };
}

test('a card payment (completed and paid) is fulfilled', async () => {
  const { h, send, order, shirts, sentToPrintful } = await setup();
  try {
    assert.equal((await send('checkout.session.completed', { payment_status: 'paid', amount_total: 1900 })).status, 200);
    assert.equal(order().payment_status, 'paid');
    assert.equal(shirts(), 1);
    assert.equal(sentToPrintful(), 1);
  } finally { h.restore(); }
});

test('a completed checkout whose payment has not cleared is not paid, minted or sent to Printful', async () => {
  const { h, send, order, shirts, sentToPrintful } = await setup();
  try {
    assert.equal((await send('checkout.session.completed', { payment_status: 'unpaid', amount_total: 1900 })).status, 200);
    assert.equal(order().payment_status, 'unpaid');
    assert.equal(order().status, 'payment_processing');
    assert.equal(shirts(), 0);
    assert.equal(sentToPrintful(), 0);
  } finally { h.restore(); }
});

test('a delayed payment is fulfilled when it succeeds, once', async () => {
  const { h, send, order, shirts, sentToPrintful } = await setup();
  try {
    await send('checkout.session.completed', { payment_status: 'unpaid', amount_total: 1900 });
    assert.equal((await send('checkout.session.async_payment_succeeded', { payment_status: 'paid', amount_total: 1900 })).status, 200);
    await send('checkout.session.async_payment_succeeded', { payment_status: 'paid', amount_total: 1900 });
    assert.equal(order().payment_status, 'paid');
    assert.equal(shirts(), 1);
    assert.equal(sentToPrintful(), 1, 'a repeated event sends nothing more');
  } finally { h.restore(); }
});

test('a delayed payment that fails leaves the order unpaid and unshipped', async () => {
  const { h, send, order, shirts, sentToPrintful } = await setup();
  try {
    await send('checkout.session.completed', { payment_status: 'unpaid', amount_total: 1900 });
    assert.equal((await send('checkout.session.async_payment_failed', { payment_status: 'unpaid', amount_total: 1900 })).status, 200);
    assert.equal(order().payment_status, 'unpaid');
    assert.equal(order().status, 'payment_failed');
    assert.equal(shirts(), 0);
    assert.equal(sentToPrintful(), 0);
  } finally { h.restore(); }
});

test('a paid session without an amount, or with the wrong one, is not fulfilled', async () => {
  for (const amount of [undefined, 100]) {
    const { h, send, order, sentToPrintful } = await setup();
    try {
      const obj = { payment_status: 'paid' };
      if (amount !== undefined) obj.amount_total = amount;
      await send('checkout.session.completed', obj);
      assert.equal(order().payment_status, 'unpaid', String(amount));
      assert.equal(sentToPrintful(), 0);
    } finally { h.restore(); }
  }
});

test('an unsigned or wrongly signed event changes nothing', async () => {
  const { h, order, sentToPrintful } = await setup();
  try {
    const body = JSON.stringify({ type: 'checkout.session.completed', data: { object: { id: 'cs_1', payment_status: 'paid', amount_total: 1900, metadata: { order_id: 'ord_1' } } } });
    assert.equal((await h.callRaw('POST', '/api/webhooks/stripe', body, {})).status, 400);
    const t = Math.floor(Date.now() / 1000);
    const sig = createHmac('sha256', 'whsec_wrong').update(`${t}.${body}`).digest('hex');
    assert.equal((await h.callRaw('POST', '/api/webhooks/stripe', body, { 'Stripe-Signature': `t=${t},v1=${sig}` })).status, 400);
    assert.equal(order().payment_status, 'unpaid');
    assert.equal(sentToPrintful(), 0);
  } finally { h.restore(); }
});
