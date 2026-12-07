'use strict';
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const root = path.join(__dirname, '..');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kolos-test-'));
const port = 32000 + Math.floor(Math.random() * 10000);
const base = `http://127.0.0.1:${port}`;
let child;

function startServer() {
  child = spawn(process.execPath, ['server.js'], { cwd: root, env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', DATA_DIR: dataDir, NODE_ENV: 'test' }, stdio: 'ignore' });
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const poll = async () => {
      try {
        const response = await fetch(`${base}/api/health`);
        if (response.ok) return resolve();
      } catch {}
      if (Date.now() - started > 8000) return reject(new Error('El servidor no inició a tiempo.'));
      setTimeout(poll, 100);
    };
    poll();
  });
}
function stopServer() {
  return new Promise((resolve) => {
    if (!child || child.exitCode !== null) return resolve();
    child.once('exit', resolve);
    child.kill('SIGTERM');
    setTimeout(() => { try { child.kill('SIGKILL'); } catch {} resolve(); }, 2000).unref();
  });
}
async function request(pathname, { method = 'GET', body, token } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(`${base}${pathname}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const type = response.headers.get('content-type') || '';
  const data = type.includes('application/json') ? await response.json() : await response.text();
  return { status: response.status, data, headers: response.headers };
}
async function login(username, password) {
  const result = await request('/api/login', { method: 'POST', body: { username, password } });
  assert.equal(result.status, 200, `Login falló para ${username}`);
  return result.data.token;
}

(async () => {
  try {
    await startServer();
    assert.equal((await request('/api/health')).data.ok, true);
    const logo = await fetch(`${base}/logo-kolos.svg`);
    assert.equal(logo.status, 200);
    assert.match(logo.headers.get('content-type'), /image\/svg\+xml/);

    const sales = await login('ventas', 'Venta2026!');
    const salesBootstrap = await request('/api/bootstrap', { token: sales });
    assert.equal(salesBootstrap.status, 200);
    assert.equal(salesBootstrap.data.orders.length, 0);
    assert.equal((await request('/api/orders', { token: sales })).status, 403);
    assert.equal((await request('/api/users', { token: sales })).status, 403);
    const profile = await request('/api/profile', { method: 'PATCH', token: sales, body: { name: 'Asesora de prueba', phone: '3001234567', photo: 'data:image/jpeg;base64,dGVzdA==' } });
    assert.equal(profile.status, 200);
    assert.equal(profile.data.user.name, 'Asesora de prueba');
    assert.match(profile.data.user.photo, /^data:image\/jpeg;base64,/);

    const incomplete = await request('/api/orders', { method: 'POST', token: sales, body: { customer: 'Cliente', phone: '3001234567', model: 'Botas Kolos Chapola' } });
    assert.equal(incomplete.status, 400, 'El backend debe rechazar pedidos incompletos');

    const orderPayload = {
      customer: 'Cliente Prueba', phone: '3001234567', email: 'cliente@example.com',
      model: 'Botas Kolos Chapola', size: '37', quantity: '2', leather: 'Cuero napa', color: 'Café',
      sole: 'Plataforma', heel: 'Plano', laces: 'Cordón plano', extras: ['Hebilla decorativa'],
      deliveryMethod: 'nacional', address: 'Calle 1 # 2-3, Bogotá', shippingPaid: 'yes',
      paymentMethod: 'Efectivo', salesperson: 'Asesora de prueba', survey: 'Excelente', price: 1, deposit: 100000
    };
    const noShippingProof = await request('/api/orders', { method: 'POST', token: sales, body: { ...orderPayload, shippingPaid: '' } });
    assert.equal(noShippingProof.status, 400, 'El envío nacional exige confirmación simulada');
    const created = await request('/api/orders', { method: 'POST', token: sales, body: orderPayload });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    const order = created.data.order;
    assert.equal(order.price, 160000 + 5000 + 12000 + 3000 + 4000);
    assert.equal(order.deliveryFee, 18000);
    assert.equal(order.totalAmount, order.price * 2 + 18000);
    assert.equal(order.balance, order.totalAmount - 100000);
    assert.equal(order.status, 'materials');
    assert.ok(order.dueDate);

    const admin = await login('admin', 'Admin2026!');
    assert.equal((await request('/api/bootstrap', { token: admin })).data.orders.length, 1);
    const userList = await request('/api/users', { token: admin });
    assert.equal(userList.status, 200);
    assert.equal(userList.data.users.find(u => u.username === 'ventas').name, 'Asesora de prueba');
    assert.match(userList.data.users.find(u => u.username === 'ventas').photo, /^data:image\/jpeg;base64,/);

    const prod = await login('produccion', 'Produccion2026!');
    const materials = await request(`/api/orders/${order.id}/materials`, { method: 'PATCH', token: prod, body: { checkedIds: order.materials.map(m => m.id) } });
    assert.equal(materials.status, 200);
    assert.equal(materials.data.order.stageIndex, 0);

    const workers = [
      ['corte','Corte2026!'], ['guarnicion','Guarnicion2026!'], ['soladura','Soladura2026!'],
      ['terminado','Terminado2026!'], ['calidad','Calidad2026!'], ['empaque','Empaque2026!']
    ];
    for (const [username, password] of workers) {
      const token = await login(username, password);
      const start = await request(`/api/orders/${order.id}/stage/start`, { method: 'POST', token, body: {} });
      assert.equal(start.status, 200, `${username} no pudo iniciar: ${JSON.stringify(start.data)}`);
      const duplicateStart = await request(`/api/orders/${order.id}/stage/start`, { method: 'POST', token, body: {} });
      assert.equal(duplicateStart.status, 409);
      const finish = await request(`/api/orders/${order.id}/stage/finish`, { method: 'POST', token, body: { notes: 'Prueba completada' } });
      assert.equal(finish.status, 200, `${username} no pudo finalizar`);
    }
    const finalState = await request('/api/bootstrap', { token: admin });
    assert.equal(finalState.data.orders[0].status, 'ready');
    const delivered = await request(`/api/orders/${order.id}/deliver`, { method: 'POST', token: admin, body: { notes: 'Entrega de prueba' } });
    assert.equal(delivered.status, 200);
    assert.equal(delivered.data.order.status, 'delivered');

    await stopServer();
    await startServer();
    const adminAfterRestart = await login('admin', 'Admin2026!');
    const persisted = await request('/api/bootstrap', { token: adminAfterRestart });
    assert.equal(persisted.data.orders.length, 1);
    assert.equal(persisted.data.orders[0].status, 'delivered');

    console.log('OK health endpoint');
    console.log('OK SVG logo MIME type');
    console.log('OK sales permissions and persistent profile photo');
    console.log('OK backend validation and server-side pricing');
    console.log('OK national shipping confirmation and totals');
    console.log('OK materials and six production stages');
    console.log('OK duplicate stage start protection');
    console.log('OK delivery registration');
    console.log('OK JSON persistence after server restart');
  } catch (error) {
    console.error('TEST FAILED:', error.stack || error);
    process.exitCode = 1;
  } finally {
    await stopServer();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
})();
