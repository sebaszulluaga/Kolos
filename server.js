'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'kolos-data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7;

const STAGES = [
  { id: 'corte', name: 'Corte', station: 'Corte' },
  { id: 'guarnicion', name: 'Guarnición', station: 'Guarnición' },
  { id: 'soladura', name: 'Soladura / montaje', station: 'Soladura' },
  { id: 'terminado', name: 'Terminado', station: 'Terminado' },
  { id: 'calidad', name: 'Control de calidad', station: 'Calidad' },
  { id: 'empaque', name: 'Empaque', station: 'Empaque' }
];

const DEFAULT_USERS = [
  { id: 'u-admin', username: 'admin', name: 'Administrador Kolos', role: 'admin', station: null, password: 'Admin2026!' },
  { id: 'u-ventas', username: 'ventas', name: 'Equipo de ventas', role: 'ventas', station: null, password: 'Venta2026!' },
  { id: 'u-produccion', username: 'produccion', name: 'Jefe de producción', role: 'produccion', station: null, password: 'Produccion2026!' },
  { id: 'u-corte', username: 'corte', name: 'Operario de corte', role: 'trabajador', station: 'Corte', password: 'Corte2026!' },
  { id: 'u-guarnicion', username: 'guarnicion', name: 'Operario de guarnición', role: 'trabajador', station: 'Guarnición', password: 'Guarnicion2026!' },
  { id: 'u-soladura', username: 'soladura', name: 'Operario de soladura', role: 'trabajador', station: 'Soladura', password: 'Soladura2026!' },
  { id: 'u-terminado', username: 'terminado', name: 'Operario de terminado', role: 'trabajador', station: 'Terminado', password: 'Terminado2026!' },
  { id: 'u-calidad', username: 'calidad', name: 'Control de calidad', role: 'trabajador', station: 'Calidad', password: 'Calidad2026!' },
  { id: 'u-empaque', username: 'empaque', name: 'Operario de empaque', role: 'trabajador', station: 'Empaque', password: 'Empaque2026!' }
];

const sessions = new Map();
const loginAttempts = new Map();
let db;

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash };
}

function verifyPassword(password, salt, expectedHash) {
  const actual = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHash, 'hex');
  return expected.length === actual.length && crypto.timingSafeEqual(actual, expected);
}

function seedDatabase() {
  if (process.env.NODE_ENV === 'production') {
    const requiredSecrets = ['INITIAL_ADMIN_PASSWORD', 'INITIAL_SALES_PASSWORD', 'INITIAL_PRODUCTION_PASSWORD'];
    const missing = requiredSecrets.filter((key) => !process.env[key] || process.env[key].length < 12);
    if (missing.length) throw new Error(`Configura variables seguras de al menos 12 caracteres antes del primer inicio: ${missing.join(', ')}`);
  }
  const envPasswords = {
    admin: process.env.INITIAL_ADMIN_PASSWORD,
    ventas: process.env.INITIAL_SALES_PASSWORD,
    produccion: process.env.INITIAL_PRODUCTION_PASSWORD,
    corte: process.env.INITIAL_CUT_PASSWORD,
    guarnicion: process.env.INITIAL_STITCH_PASSWORD,
    soladura: process.env.INITIAL_ASSEMBLY_PASSWORD,
    terminado: process.env.INITIAL_FINISH_PASSWORD,
    calidad: process.env.INITIAL_QUALITY_PASSWORD,
    empaque: process.env.INITIAL_PACKING_PASSWORD
  };
  const users = DEFAULT_USERS.map((user) => {
    const initialPassword = envPasswords[user.username] || user.password;
    if (process.env.NODE_ENV === 'production' && (!initialPassword || initialPassword.length < 12)) throw new Error(`Configura una contraseña inicial de al menos 12 caracteres para ${user.username}.`);
    const credentials = hashPassword(initialPassword);
    return {
      id: user.id,
      username: user.username,
      name: user.name,
      role: user.role,
      station: user.station,
      salt: credentials.salt,
      passwordHash: credentials.hash
    };
  });
  return { users, orders: [], notifications: [], orderCounters: {}, createdAt: new Date().toISOString() };
}

function loadDatabase() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(DB_FILE)) {
    db = seedDatabase();
    saveDatabase();
    return;
  }
  try {
    db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    if (!Array.isArray(db.users)) db.users = seedDatabase().users;
    const adminSeed = seedDatabase().users.find((u) => u.role === 'admin');
    if (adminSeed && !db.users.some((u) => u.role === 'admin')) db.users.push(adminSeed);
    if (!Array.isArray(db.orders)) db.orders = [];
    if (!db.users.some((u) => u.username === 'empaque')) {
      const packagingSeed = seedDatabase().users.find((u) => u.username === 'empaque');
      if (packagingSeed) db.users.push(packagingSeed);
    }
    if (!db.users.some((u) => u.username === 'empaque')) {
      const packagingSeed = seedDatabase().users.find((u) => u.username === 'empaque');
      if (packagingSeed) db.users.push(packagingSeed);
    }
    if (!Array.isArray(db.notifications)) db.notifications = [];
    if (!db.orderCounters || typeof db.orderCounters !== 'object') db.orderCounters = {};
  } catch (error) {
    console.error('No se pudo leer la base de datos:', error.message);
    throw error;
  }
}

function saveDatabase() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tempFile = `${DB_FILE}.tmp`;
  fs.writeFileSync(tempFile, JSON.stringify(db, null, 2), 'utf8');
  fs.renameSync(tempFile, DB_FILE);
}

function json(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  res.end(body);
}

function getRequestBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1200 * 1024) {
        reject(new Error('El cuerpo de la solicitud supera el límite permitido.'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); }
      catch { reject(new Error('El formato de los datos no es válido.')); }
    });
    req.on('error', reject);
  });
}

function cleanText(value, max = 300) {
  return String(value ?? '').trim().slice(0, max);
}

function getUser(req) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  const session = sessions.get(token);
  if (!session || session.expiresAt < Date.now()) {
    if (token) sessions.delete(token);
    return null;
  }
  return db.users.find((user) => user.id === session.userId) || null;
}

function requireUser(req, res, allowedRoles = null) {
  const user = getUser(req);
  if (!user) {
    json(res, 401, { error: 'Tu sesión expiró. Inicia sesión nuevamente.' });
    return null;
  }
  if (allowedRoles && !allowedRoles.includes(user.role)) {
    json(res, 403, { error: 'No tienes permisos para realizar esta acción.' });
    return null;
  }
  return user;
}

function safeUser(user) {
  return { id: user.id, username: user.username, name: user.name, role: user.role, station: user.station, phone: user.phone || '', photo: user.photo || '' };
}

function addNotification({ title, message, orderCode = null, targetRoles = [], targetStations = [] }) {
  db.notifications.unshift({
    id: crypto.randomUUID(),
    title,
    message,
    orderCode,
    targetRoles,
    targetStations,
    createdAt: new Date().toISOString(),
    readBy: {}
  });
  db.notifications = db.notifications.slice(0, 300);
}

function visibleNotifications(user) {
  return db.notifications
    .filter((item) => item.targetRoles.includes(user.role) || (user.station && item.targetStations.includes(user.station)))
    .slice(0, 40)
    .map((item) => ({ ...item, unread: !item.readBy[user.id] }));
}

function orderById(id) {
  return db.orders.find((order) => order.id === id || order.code === id);
}

const CATALOG = {
  models: { 'Botas Kolos Chapola': 160000, 'Botas Kolos Cafeto': 170000, 'Botas Kolos Arriero': 175000, 'Botas Kolos Sendero': 160000, 'Botas Kolos Colino': 175000, 'Botas Kolos Yarumo': 180000, 'Botas Kolos Micelio': 170000, 'Botas Kolos Comando': 250000, 'Botas Kolos Agropecuario': 170000, 'Botas Kolos Montaña': 175000, 'Botas Kolos Potro': 200000, 'Botas Don Kolos': 220000, 'Botas Kolos Trocha': 260000, 'Botas Kolos Nativa': 240000 },
  leather: { 'Cuero vacuno': 0, 'Cuero napa': 5000, 'Gamuza': 8000, 'Charol': 6000, 'Texturizado': 7000 },
  sole: { 'Suela clásica': 0, 'Antideslizante': 5000, 'Plataforma': 12000, 'Liviana': 8000 },
  laces: { 'Sin cordón': 0, 'Cordón plano': 3000, 'Cordón redondo': 3000, 'Elástico lateral': 4000 },
  heel: { 'Plano': 0, '3 cm': 5000, '5 cm': 8000 },
  extras: { 'Hebilla decorativa': 4000, 'Moño decorativo': 4000, 'Plantilla confort': 3000, 'Aplique especial': 5000 },
  colors: ['Negro', 'Café', 'Miel', 'Marrón', 'Verde oliva', 'Beige', 'Vino', 'Azul'],
  payments: ['Efectivo', 'Transferencia / Nequi', 'Tarjeta débito / crédito', 'PSE (simulado)']
};

function estimateDueDateBusinessDays(days) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  const date = new Date(Date.UTC(Number(values.year), Number(values.month)-1, Number(values.day), 12));
  let added = 0;
  while (added < days) { date.setUTCDate(date.getUTCDate()+1); const day = date.getUTCDay(); if (day !== 0 && day !== 6) added++; }
  return date.toISOString().slice(0,10);
}

function createOrder(body, user) {
  const customer = cleanText(body.customer, 100);
  const phone = cleanText(body.phone, 30);
  const model = cleanText(body.model, 80);
  const leather = cleanText(body.leather, 60);
  const color = cleanText(body.color, 40);
  const sole = cleanText(body.sole, 60);
  const heel = cleanText(body.heel, 40);
  const laces = cleanText(body.laces, 60);
  const size = cleanText(body.size, 10);
  const paymentMethod = cleanText(body.paymentMethod, 60);
  const deliveryMethod = cleanText(body.deliveryMethod, 20);
  const survey = cleanText(body.survey, 60);
  const salesperson = user.role === 'ventas' ? user.name : cleanText(body.salesperson || user.name, 100);
  if (!customer || !phone || !model || !leather || !color || !sole || !heel || !laces || !size || !paymentMethod || !survey || !salesperson) throw new Error('Completa todos los campos obligatorios del pedido.');
  if (!Object.hasOwn(CATALOG.models, model)) throw new Error('El modelo seleccionado no existe en el catálogo.');
  if (!CATALOG.colors.includes(color)) throw new Error('El color seleccionado no existe en el catálogo.');
  if (!CATALOG.payments.includes(paymentMethod)) throw new Error('Selecciona un medio de pago válido.');
  if (!/^([3][4-9]|4[0-2])$/.test(size)) throw new Error('Selecciona una talla válida entre 34 y 42.');
  if (!Object.hasOwn(CATALOG.leather, leather) || !Object.hasOwn(CATALOG.sole, sole) || !Object.hasOwn(CATALOG.heel, heel) || !Object.hasOwn(CATALOG.laces, laces)) throw new Error('Una de las opciones de personalización no es válida.');
  if (!['tienda', 'pereira', 'nacional'].includes(deliveryMethod)) throw new Error('Selecciona una modalidad de entrega válida.');
  if (!['Excelente', 'Buena', 'Regular', 'Podría mejorar'].includes(survey)) throw new Error('Registra la encuesta de experiencia.');
  if (deliveryMethod !== 'tienda' && !cleanText(body.address, 250)) throw new Error('La dirección es obligatoria para los envíos.');
  if (deliveryMethod === 'nacional' && body.shippingPaid !== 'yes' && body.shippingPaid !== true) throw new Error('Confirma el pago simulado del envío nacional de $18.000.');

  const extras = Array.isArray(body.extras) ? body.extras.map((item) => cleanText(item, 60)).filter((item) => Object.hasOwn(CATALOG.extras, item)).slice(0, 10) : [];
  const quantity = Math.max(1, Math.min(20, Number.parseInt(body.quantity, 10) || 1));
  const priceBreakdown = {
    base: CATALOG.models[model], leather: CATALOG.leather[leather], sole: CATALOG.sole[sole],
    heel: CATALOG.heel[heel], laces: CATALOG.laces[laces], extras: extras.reduce((sum, item) => sum + CATALOG.extras[item], 0)
  };
  const unitPrice = Object.values(priceBreakdown).reduce((sum, value) => sum + value, 0);
  const deliveryFee = deliveryMethod === 'nacional' ? 18000 : 0;
  const totalAmount = unitPrice * quantity + deliveryFee;
  const deposit = Math.max(0, Number(body.deposit) || 0);
  if (!Number.isFinite(deposit) || deposit > totalAmount) throw new Error('El abono no puede superar el total del pedido.');
  const dueDays = deliveryMethod === 'nacional' ? 6 : deliveryMethod === 'pereira' ? 4 : 3;
  const dueDate = estimateDueDateBusinessDays(dueDays);

  const year = new Date().getFullYear();
  db.orderCounters[year] = (db.orderCounters[year] || 0) + 1;
  const code = `MIL-${year}-${String(db.orderCounters[year]).padStart(4, '0')}`;
  const materials = [
    { id: 'cuero', label: `Cuero ${leather.toLowerCase()} color ${color}`, checked: false },
    { id: 'suela', label: `Suela ${sole.toLowerCase()}`, checked: false },
    { id: 'forro', label: 'Forro y plantilla interior', checked: false },
    { id: 'hilo', label: 'Hilo y elementos de costura', checked: false }
  ];
  if (laces !== 'Sin cordón') materials.push({ id: 'cordones', label: `Cordones: ${laces}`, checked: false });
  if (extras.length) materials.push({ id: 'accesorios', label: `Accesorios: ${extras.join(', ')}`, checked: false });
  if (heel !== 'Plano') materials.push({ id: 'tacon', label: `Tacón ${heel}`, checked: false });

  const order = {
    id: crypto.randomUUID(), code,
    createdAt: new Date().toISOString(),
    customer, phone,
    email: cleanText(body.email, 120),
    deliveryMethod,
    design: cleanText(body.design, 60),
    laces,
    paymentMethod,
    paymentStatus: 'simulado',
    salesperson,
    survey,
    deliveryFee,
    totalAmount,
    priceBreakdown,
    address: cleanText(body.address, 250),
    dueDate,
    model,
    size,
    leather, color, sole, heel, extras,
    quantity,
    price: unitPrice,
    deposit,
    balance: totalAmount - deposit,
    notes: cleanText(body.notes, 1000),
    materials,
    materialsReady: false,
    stageIndex: -1,
    status: 'materials',
    stageRecords: [],
    history: [{ at: new Date().toISOString(), event: 'Pedido creado', detail: 'Pedido registrado en el punto de venta.', by: user.name }],
    createdBy: user.name,
    deliveredAt: null,
    deliveredBy: null,
    deliveryNotes: ''
  };
  db.orders.unshift(order);
  addNotification({
    title: 'Nuevo pedido recibido',
    message: `${code} · ${customer} · requiere preparación de materiales.`,
    orderCode: code,
    targetRoles: ['produccion']
  });
  saveDatabase();
  return order;
}

function addHistory(order, event, detail, user) {
  order.history.unshift({ at: new Date().toISOString(), event, detail, by: user.name });
}

function serveStatic(req, res, pathname) {
  let requested = pathname === '/' ? '/index.html' : decodeURIComponent(pathname);
  const filePath = path.normalize(path.join(PUBLIC_DIR, requested));
  const relative = path.relative(PUBLIC_DIR, filePath);
  if (relative.startsWith('..') || path.isAbsolute(relative)) return json(res, 403, { error: 'Acceso denegado.' });
  fs.readFile(filePath, (error, content) => {
    if (error) return json(res, 404, { error: 'No se encontró el recurso solicitado.' });
    const ext = path.extname(filePath).toLowerCase();
    const types = {
      '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
      '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json; charset=utf-8',
      '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon'
    };
    res.writeHead(200, {
      'Content-Type': types[ext] || 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600'
    });
    res.end(content);
  });
}

async function handleApi(req, res, pathname) {
  if (req.method === 'GET' && pathname === '/api/health') return json(res, 200, { ok: true, app: 'Kolos Producción' });

  if (req.method === 'POST' && pathname === '/api/login') {
    const body = await getRequestBody(req);
    const ip = req.socket.remoteAddress || 'unknown';
    const attempts = loginAttempts.get(ip) || { count: 0, resetAt: Date.now() + 15 * 60 * 1000 };
    if (attempts.resetAt < Date.now()) { attempts.count = 0; attempts.resetAt = Date.now() + 15 * 60 * 1000; }
    if (attempts.count >= 8) return json(res, 429, { error: 'Demasiados intentos. Espera 15 minutos e inténtalo de nuevo.' });
    const username = cleanText(body.username, 60).toLowerCase();
    const user = db.users.find((item) => item.username.toLowerCase() === username);
    if (!user || !verifyPassword(String(body.password || ''), user.salt, user.passwordHash)) {
      attempts.count += 1; loginAttempts.set(ip, attempts);
      return json(res, 401, { error: 'Usuario o contraseña incorrectos.' });
    }
    loginAttempts.delete(ip);
    const token = crypto.randomBytes(32).toString('hex');
    sessions.set(token, { userId: user.id, expiresAt: Date.now() + SESSION_TTL_MS });
    return json(res, 200, { token, user: safeUser(user) });
  }

  if (req.method === 'POST' && pathname === '/api/logout') {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    sessions.delete(token);
    return json(res, 200, { ok: true });
  }

  const user = requireUser(req, res);
  if (!user) return;
  if (user.role === 'ventas' && !((req.method === 'GET' && pathname === '/api/bootstrap') || (req.method === 'POST' && pathname === '/api/orders') || (req.method === 'PATCH' && pathname === '/api/profile'))) return json(res, 403, { error: 'El perfil de ventas solo puede registrar pedidos.' });

  if (req.method === 'GET' && pathname === '/api/users') {
    if (user.role !== 'admin') return json(res, 403, { error: 'Solo administración puede consultar usuarios.' });
    return json(res, 200, { users: db.users.map(safeUser) });
  }

  if (req.method === 'GET' && pathname === '/api/users') {
    if (user.role !== 'admin') return json(res, 403, { error: 'Solo administración puede consultar usuarios.' });
    return json(res, 200, { users: db.users.map(safeUser) });
  }

  if (req.method === 'GET' && pathname === '/api/bootstrap') {
    const visibleOrders = user.role === 'ventas' ? [] : user.role === 'trabajador'
      ? db.orders.filter((order) => order.status === 'production' && STAGES[order.stageIndex]?.station === user.station)
      : db.orders;
    return json(res, 200, {
      user: safeUser(user),
      orders: visibleOrders,
      notifications: visibleNotifications(user),
      stages: STAGES
    });
  }

  if (req.method === 'PATCH' && pathname === '/api/profile') {
    const body = await getRequestBody(req);
    const name = cleanText(body.name, 100);
    const phone = cleanText(body.phone, 30);
    const photo = typeof body.photo === 'string' && body.photo.startsWith('data:image/') && body.photo.length <= 850000 ? body.photo : (body.photo === '' ? '' : user.photo || '');
    if (!name) return json(res, 400, { error: 'El nombre del encargado es obligatorio.' });
    user.name = name;
    user.phone = phone;
    user.photo = photo;
    saveDatabase();
    return json(res, 200, { user: safeUser(user) });
  }

  if (req.method === 'POST' && pathname === '/api/orders') {
    if (!['ventas', 'produccion', 'admin'].includes(user.role)) return json(res, 403, { error: 'No tienes permisos para crear pedidos.' });
    const body = await getRequestBody(req);
    try {
      const order = createOrder(body, user);
      return json(res, 201, { order });
    } catch (error) {
      return json(res, 400, { error: error.message });
    }
  }

  if (req.method === 'POST' && pathname === '/api/notifications/read') {
    const body = await getRequestBody(req);
    const ids = Array.isArray(body.ids) ? body.ids : [];
    for (const notification of db.notifications) {
      if (!ids.length || ids.includes(notification.id)) notification.readBy[user.id] = new Date().toISOString();
    }
    saveDatabase();
    return json(res, 200, { ok: true });
  }

  const materialsMatch = pathname.match(/^\/api\/orders\/([^/]+)\/materials$/);
  if (req.method === 'PATCH' && materialsMatch) {
    if (!['produccion', 'admin'].includes(user.role)) return json(res, 403, { error: 'Solo producción o administración pueden confirmar materiales.' });
    const order = orderById(decodeURIComponent(materialsMatch[1]));
    if (!order) return json(res, 404, { error: 'Pedido no encontrado.' });
    if (order.status !== 'materials') return json(res, 409, { error: 'Este pedido ya salió de la etapa de materiales.' });
    const body = await getRequestBody(req);
    const checkedIds = new Set(Array.isArray(body.checkedIds) ? body.checkedIds : []);
    order.materials.forEach((material) => { material.checked = checkedIds.has(material.id); });
    if (!order.materials.every((material) => material.checked)) {
      saveDatabase();
      return json(res, 400, { error: 'Marca todos los materiales como separados antes de enviar el pedido a corte.', order });
    }
    order.materialsReady = true;
    order.stageIndex = 0;
    order.status = 'production';
    addHistory(order, 'Materiales separados', 'Todos los materiales fueron verificados. El pedido pasó a Corte.', user);
    addNotification({
      title: 'Pedido listo para corte', message: `${order.code} · Los materiales están completos.`, orderCode: order.code,
      targetRoles: ['admin', 'produccion'], targetStations: ['Corte']
    });
    saveDatabase();
    return json(res, 200, { order });
  }

  const stageMatch = pathname.match(/^\/api\/orders\/([^/]+)\/stage\/(start|finish)$/);
  if (req.method === 'POST' && stageMatch) {
    if (user.role !== 'trabajador') return json(res, 403, { error: 'Esta acción está reservada para los trabajadores de producción.' });
    const order = orderById(decodeURIComponent(stageMatch[1]));
    if (!order) return json(res, 404, { error: 'Pedido no encontrado.' });
    if (order.status !== 'production' || order.stageIndex < 0 || order.stageIndex >= STAGES.length) {
      return json(res, 409, { error: 'El pedido no tiene una etapa de producción pendiente.' });
    }
    const currentStage = STAGES[order.stageIndex];
    if (currentStage.station !== user.station) return json(res, 403, { error: `Este pedido está en ${currentStage.name}, no en tu estación (${user.station}).` });
    const action = stageMatch[2];
    let record = order.stageRecords.find((item) => item.stageIndex === order.stageIndex);
    if (action === 'start') {
      if (record && record.startedAt && !record.finishedAt) return json(res, 409, { error: 'Esta etapa ya fue iniciada.' });
      record = { stageIndex: order.stageIndex, stageName: currentStage.name, startedAt: new Date().toISOString(), startedBy: user.name, finishedAt: null, finishedBy: null, notes: '' };
      order.stageRecords = order.stageRecords.filter((item) => item.stageIndex !== order.stageIndex);
      order.stageRecords.push(record);
      addHistory(order, `Inicio: ${currentStage.name}`, 'El trabajador inició esta etapa.', user);
      saveDatabase();
      return json(res, 200, { order });
    }
    if (!record || !record.startedAt) return json(res, 409, { error: 'Primero debes iniciar esta etapa.' });
    if (record.finishedAt) return json(res, 409, { error: 'Esta etapa ya fue finalizada.' });
    const body = await getRequestBody(req);
    record.finishedAt = new Date().toISOString();
    record.finishedBy = user.name;
    record.notes = cleanText(body.notes, 500);
    addHistory(order, `Finalizado: ${currentStage.name}`, record.notes || 'Etapa completada.', user);
    order.stageIndex += 1;
    if (order.stageIndex >= STAGES.length) {
      order.status = 'ready';
      addHistory(order, 'Producción terminada', 'El calzado superó todas las etapas y está listo para entregar.', user);
      addNotification({
        title: 'Calzado listo para entregar', message: `${order.code} · ${order.customer} · producción completada.`, orderCode: order.code,
        targetRoles: ['admin', 'produccion']
      });
    } else {
      const nextStage = STAGES[order.stageIndex];
      addNotification({
        title: `Pedido en ${nextStage.name}`, message: `${order.code} · ${order.customer} · listo para iniciar en ${nextStage.name}.`, orderCode: order.code,
        targetRoles: ['admin', 'produccion'], targetStations: [nextStage.station]
      });
    }
    saveDatabase();
    return json(res, 200, { order });
  }

  const deliverMatch = pathname.match(/^\/api\/orders\/([^/]+)\/deliver$/);
  if (req.method === 'POST' && deliverMatch) {
    if (!['produccion', 'admin'].includes(user.role)) return json(res, 403, { error: 'Solo administración puede registrar la entrega.' });
    const order = orderById(decodeURIComponent(deliverMatch[1]));
    if (!order) return json(res, 404, { error: 'Pedido no encontrado.' });
    if (order.status !== 'ready') return json(res, 409, { error: 'El pedido debe estar terminado y aprobado por calidad antes de entregarlo.' });
    const body = await getRequestBody(req);
    order.status = 'delivered';
    order.deliveredAt = new Date().toISOString();
    order.deliveredBy = user.name;
    order.deliveryNotes = cleanText(body.notes, 500);
    addHistory(order, 'Pedido entregado', order.deliveryNotes || (order.deliveryMethod !== 'tienda' ? 'Pedido despachado al cliente.' : 'Cliente recogió el pedido en tienda.'), user);
    addNotification({ title: 'Pedido entregado', message: `${order.code} · ${order.customer} · entrega registrada.`, orderCode: order.code, targetRoles: ['admin', 'produccion'] });
    saveDatabase();
    return json(res, 200, { order });
  }

  return json(res, 404, { error: 'Ruta API no encontrada.' });
}

const server = http.createServer(async (req, res) => {
  // Cabeceras defensivas básicas. La autenticación se aplica a todas las rutas API privadas.
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');

  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  try {
    if (url.pathname.startsWith('/api/')) {
      await handleApi(req, res, url.pathname);
    } else if (['GET', 'HEAD'].includes(req.method)) {
      serveStatic(req, res, url.pathname);
    } else {
      json(res, 405, { error: 'Método no permitido.' });
    }
  } catch (error) {
    console.error('Error en solicitud:', error);
    if (!res.headersSent) json(res, 500, { error: 'Ocurrió un error interno. Intenta nuevamente.' });
    else res.end();
  }
});

loadDatabase();
server.listen(PORT, HOST, () => {
  console.log(`Kolos Producción disponible en http://${HOST}:${PORT}`);
  console.log(`Base de datos: ${DB_FILE}`);
});

process.on('SIGINT', () => { saveDatabase(); process.exit(0); });
process.on('SIGTERM', () => { saveDatabase(); process.exit(0); });
