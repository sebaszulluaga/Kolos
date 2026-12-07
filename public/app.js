'use strict';

const STAGES = [
  { id: 'corte', name: 'Corte', station: 'Corte' },
  { id: 'guarnicion', name: 'Guarnición', station: 'Guarnición' },
  { id: 'soladura', name: 'Soladura / montaje', station: 'Soladura' },
  { id: 'terminado', name: 'Terminado', station: 'Terminado' },
  { id: 'calidad', name: 'Control de calidad', station: 'Calidad' },
  { id: 'empaque', name: 'Empaque', station: 'Empaque' }
];

const state = {
  token: localStorage.getItem('kolos_token') || '',
  user: null,
  orders: [],
  notifications: [],
  activeView: 'dashboard',
  currentOrderId: null,
  installPrompt: null,
  polling: null,
  lastNotificationIds: new Set()
};

const app = document.getElementById('app');
const LOGIN_MARKUP = app.innerHTML;
const toastEl = document.getElementById('toast');

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
}

function formatDate(value, includeTime = false) {
  if (!value) return 'Sin definir';
  const date = new Date(value.length === 10 ? `${value}T12:00:00` : value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('es-CO', includeTime ? { dateStyle: 'medium', timeStyle: 'short' } : { dateStyle: 'medium' }).format(date);
}

function formatCurrency(value) {
  return new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 }).format(Number(value || 0));
}

function roleLabel(user = state.user) {
  if (!user) return '';
  if (user.role === 'ventas') return 'Punto de venta · pedidos';
  if (user.role === 'admin') return 'Administración';
  if (user.role === 'produccion') return 'Jefatura de producción';
  return `Estación de ${user.station}`;
}

function showToast(message, type = 'success') {
  toastEl.textContent = message;
  toastEl.className = `toast show${type === 'error' ? ' error' : ''}`;
  window.clearTimeout(showToast.timer);
  showToast.timer = window.setTimeout(() => { toastEl.className = 'toast'; }, 3300);
}

async function api(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (state.token) headers.Authorization = `Bearer ${state.token}`;
  if (options.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
  const response = await fetch(path, { ...options, headers });
  let data = {};
  try { data = await response.json(); } catch { data = {}; }
  if (response.status === 401 && path !== '/api/login') {
    logout(false);
    throw new Error('Tu sesión expiró. Ingresa nuevamente.');
  }
  if (!response.ok) throw new Error(data.error || 'No fue posible completar la solicitud.');
  return data;
}

function getOrder(id) {
  return state.orders.find((order) => order.id === id || order.code === id);
}

function orderStatus(order) {
  if (order.status === 'materials') return { label: 'Pendiente de materiales', className: 'status-materials' };
  if (order.status === 'ready') return { label: 'Listo para entregar', className: 'status-ready' };
  if (order.status === 'delivered') return { label: 'Entregado', className: 'status-delivered' };
  const stage = STAGES[order.stageIndex];
  return { label: stage ? stage.name : 'En producción', className: 'status-production' };
}

function progressPercent(order) {
  if (order.status === 'delivered' || order.status === 'ready') return 100;
  if (order.status === 'materials') return 0;
  const done = (order.stageRecords || []).filter((record) => record.finishedAt).length;
  return Math.round((done / STAGES.length) * 100);
}

function navItems() {
  if (state.user.role === 'ventas') return [];
  if (state.user.role === 'admin') return [
    { id: 'dashboard', icon: '⌂', label: 'Resumen' },
    { id: 'orders', icon: '▤', label: 'Todos los pedidos' },
    { id: 'materials', icon: '◇', label: 'Materiales' }
  ];
  if (state.user.role === 'produccion') return [
    { id: 'dashboard', icon: '⌂', label: 'Resumen' },
    { id: 'materials', icon: '◇', label: 'Materiales' },
    { id: 'orders', icon: '▤', label: 'Pedidos' }
  ];
  return [{ id: 'station', icon: '◷', label: 'Mi estación' }];
}

function viewTitle() {
  const titles = {
    dashboard: 'Resumen de producción', newOrder: 'Registrar pedido', orders: 'Pedidos', materials: 'Preparación de materiales',
    station: `Estación de ${state.user?.station || ''}`, detail: 'Detalle del pedido', notifications: 'Notificaciones'
  };
  return titles[state.activeView] || 'Kolos Producción';
}

function renderNavButton(item, mobile = false) {
  return `<button class="nav-btn ${state.activeView === item.id ? 'active' : ''}" data-action="nav" data-view="${item.id}">
    <span class="nav-icon" aria-hidden="true">${item.icon}</span><span>${item.label}</span>
  </button>`;
}

function renderShell() {
  const items = navItems();
  const profilePhoto = state.user.photo || localStorage.getItem(`kolos_photo_${state.user.id}`) || '';
  const avatarMarkup = profilePhoto ? `<img src="${profilePhoto}" alt="Foto de perfil">` : escapeHtml((state.user.name || 'M').slice(0, 1).toUpperCase());
  const unread = state.notifications.filter((item) => item.unread).length;
  app.innerHTML = `
    <div class="app-shell ${state.user.role === 'ventas' ? 'sales-kiosk-shell' : ''}">
      ${state.user.role === 'ventas' ? '' : `<aside class="sidebar">
        <div class="brand-lockup"><img class="brand-logo-small" src="/logo-kolos.svg" alt=""><div><div class="brand-name">KOLOS</div><div class="brand-subtitle">SHOES · PRODUCCIÓN</div></div></div>
        <div class="side-caption">MENÚ PRINCIPAL</div>
        <nav class="side-nav">${items.map((item) => renderNavButton(item)).join('')}</nav>
        <div class="sidebar-bottom">
          <div class="user-mini"><label class="avatar-upload" title="Cambiar foto de perfil"><span class="avatar">${avatarMarkup}</span><input type="file" id="profilePhoto" accept="image/*" hidden></label><div><strong>${escapeHtml(state.user.name)}</strong><small>${escapeHtml(roleLabel())}</small></div></div>
          <button class="logout-btn" data-action="edit-profile">Editar perfil</button><button class="logout-btn" data-action="logout">Cerrar sesión</button>
        </div>
      </aside>`}
      <main class="main-area">
        <header class="topbar">
          <div class="topbar-title">KOLOS · BOTAS<strong>${escapeHtml(viewTitle())}</strong></div>
          <div class="top-actions">
            ${state.user.role === 'ventas' ? '' : `<button class="icon-btn" title="Notificaciones" aria-label="Notificaciones" data-action="nav" data-view="notifications">♧${unread ? '<span class="notification-dot"></span>' : ''}</button><button class="icon-btn" title="Actualizar" aria-label="Actualizar" data-action="refresh">↻</button>`}
            <button class="profile-top-btn" data-action="edit-profile">Editar perfil</button><button class="icon-btn" title="Cerrar sesión" aria-label="Cerrar sesión" data-action="logout">↗</button>
          </div>
        </header>
        <section class="content" id="viewContent">${renderCurrentView()}</section>
      </main>
      ${state.user.role === 'ventas' ? '' : `<nav class="mobile-nav">${items.map((item) => renderNavButton(item, true)).join('')}<button class="nav-btn ${state.activeView === 'notifications' ? 'active' : ''}" data-action="nav" data-view="notifications"><span class="nav-icon">♧</span><span>Avisos${unread ? ` (${unread})` : ''}</span></button></nav>`}
    </div>`;
}


function openProfileEditor() {
  const existing = document.getElementById('profileModal');
  if (existing) existing.remove();
  const photo = state.user.photo || '';
  const initials = escapeHtml((state.user.name || 'M').slice(0,1).toUpperCase());
  const modal = document.createElement('div');
  modal.id = 'profileModal';
  modal.className = 'profile-modal-backdrop';
  modal.innerHTML = `
    <section class="profile-modal" role="dialog" aria-modal="true" aria-labelledby="profileTitle">
      <div class="profile-modal-head"><div><p class="eyebrow">MI CUENTA</p><h2 id="profileTitle">Editar perfil</h2><p class="muted">Actualiza los datos del encargado de este usuario.</p></div><button type="button" class="profile-close" data-action="close-profile" aria-label="Cerrar">×</button></div>
      <form id="profileForm">
        <div class="profile-photo-picker"><div class="profile-preview" id="profilePreview">${photo ? `<img src="${photo}" alt="Foto actual">` : initials}</div><label class="btn btn-outline btn-small">Cambiar fotografía<input type="file" id="profileImageInput" accept="image/*" hidden></label><small>JPG o PNG. La imagen se optimiza para sincronizarla con los demás dispositivos.</small></div>
        <input type="hidden" name="photo" id="profilePhotoData" value="${photo}">
        <label>Nombre del encargado<input name="name" required maxlength="100" value="${escapeHtml(state.user.name || '')}" placeholder="Nombre completo"></label>
        <label>Teléfono de contacto<input name="phone" maxlength="30" value="${escapeHtml(state.user.phone || '')}" placeholder="Teléfono / WhatsApp"></label>
        <div class="profile-modal-actions"><button type="button" class="btn btn-outline" data-action="close-profile">Cancelar</button><button type="submit" class="btn btn-primary">Guardar cambios</button></div>
        <p id="profileError" class="form-error" role="alert"></p>
      </form>
    </section>`;
  document.body.appendChild(modal);
}

function renderCurrentView() {
  if (state.user?.role === 'ventas') return renderNewOrder();
  if (state.activeView === 'dashboard') return renderDashboard();
  if (state.activeView === 'newOrder') return renderNewOrder();
  if (state.activeView === 'orders') return renderOrders();
  if (state.activeView === 'materials') return renderMaterials();
  if (state.activeView === 'station') return renderStation();
  if (state.activeView === 'detail') return renderOrderDetail();
  if (state.activeView === 'notifications') return renderNotifications();
  return renderDashboard();
}

function renderDashboard() {
  const active = state.orders.filter((order) => ['materials', 'production'].includes(order.status)).length;
  const production = state.orders.filter((order) => order.status === 'production').length;
  const ready = state.orders.filter((order) => order.status === 'ready').length;
  const delivered = state.orders.filter((order) => order.status === 'delivered').length;
  const totalValue = state.orders.reduce((sum, order) => sum + Number(order.totalAmount || (Number(order.price || 0) * Number(order.quantity || 1) + Number(order.deliveryFee || 0))), 0);
  const outstanding = state.orders.reduce((sum, order) => sum + Number(order.balance || 0), 0);
  const recent = state.orders.slice(0, 6);
  const notifications = state.notifications.slice(0, 5);
  return `
    <div class="page-heading"><div><p class="eyebrow">VISTA GENERAL</p><h1>Buen día, ${escapeHtml(state.user.name.split(' ')[0])}</h1><p>Este es el estado actual de los pedidos y la producción.</p></div><div class="page-actions">${state.user.role === 'ventas' ? '<button class="btn btn-primary" data-action="nav" data-view="newOrder">＋ Crear pedido</button>' : '<button class="btn btn-secondary" data-action="nav" data-view="materials">Revisar materiales →</button>'}</div></div>
    <div class="stats-grid">
      ${statCard('Pedidos abiertos', active, '◷', 'Requieren atención')}
      ${statCard('En producción', production, '✦', 'En alguna etapa de fabricación')}
      ${statCard('Listos para entregar', ready, '✓', 'Producción finalizada')}
      ${statCard('Entregados', delivered, '⌑', 'Pedidos completados')}
      ${statCard('Valor de pedidos', formatCurrency(totalValue), '$', 'Valor total registrado')}
      ${statCard('Saldo pendiente', formatCurrency(outstanding), '◷', 'Abonos por completar')}
    </div>
    <div class="dashboard-grid">
      <section class="panel"><div class="panel-head"><div><h2>Pedidos recientes</h2><p>Últimos pedidos registrados</p></div><button class="btn btn-outline btn-small" data-action="nav" data-view="orders">Ver todos</button></div><div class="panel-body">${recent.length ? `<div class="order-list">${recent.map(renderOrderRow).join('')}</div>` : emptyState('Aún no hay pedidos','Cuando ventas registre un pedido, aparecerá aquí.','＋')}</div></section>
      <section class="panel"><div class="panel-head"><div><h2>Actividad reciente</h2><p>Avisos de producción</p></div><button class="btn btn-outline btn-small" data-action="nav" data-view="notifications">Ver avisos</button></div><div class="panel-body">${notifications.length ? `<div class="notification-list">${notifications.map(renderNotification).join('')}</div>` : emptyState('Sin novedades','Los cambios de estado aparecerán aquí.','♧')}</div></section>
    </div>`;
}

function statCard(label, value, icon, foot) {
  return `<div class="stat-card"><div class="stat-top"><span>${label}</span><span class="stat-icon">${icon}</span></div><div class="stat-value">${value}</div><div class="stat-foot">${foot}</div></div>`;
}

function renderOrderRow(order) {
  const status = orderStatus(order);
  return `<div class="order-row"><div class="order-main"><strong>${escapeHtml(order.code)} · ${escapeHtml(order.model)}</strong><span>${escapeHtml(order.customer)} · Talla ${escapeHtml(order.size)}</span><div class="progress-track"><div class="progress-fill" style="width:${progressPercent(order)}%"></div></div></div><div class="order-meta">Entrega: ${formatDate(order.dueDate)}<br>${order.quantity} par(es)</div><span class="status ${status.className}">${escapeHtml(status.label)}</span><button class="btn btn-outline btn-small" data-action="open-order" data-id="${order.id}">Abrir</button></div>`;
}

function renderNotification(item) {
  return `<div class="notification-item ${item.unread ? 'unread' : ''}"><strong>${escapeHtml(item.title)}</strong><p>${escapeHtml(item.message)}</p><time>${formatDate(item.createdAt, true)}</time></div>`;
}

function emptyState(title, description, icon = '◇') {
  return `<div class="empty-state"><div class="empty-icon">${icon}</div><strong>${escapeHtml(title)}</strong><p>${escapeHtml(description)}</p></div>`;
}


function estimateBusinessDays(days) {
  const date = new Date(); let added = 0;
  while (added < days) { date.setDate(date.getDate() + 1); if (date.getDay() !== 0 && date.getDay() !== 6) added++; }
  return date.toISOString().slice(0,10);
}

function renderNewOrder() {
  const due = estimateBusinessDays(3);
  const products = [['Botas Kolos Chapola','Bota',160000,'kolos-chapola.jpg'], ['Botas Kolos Cafeto','Bota',170000,'kolos-cafeto.jpg'], ['Botas Kolos Arriero','Bota',175000,'kolos-arriero.jpg'], ['Botas Kolos Sendero','Bota',160000,'kolos-sendero.jpg'], ['Botas Kolos Colino','Bota',175000,'kolos-colino.jpg'], ['Botas Kolos Yarumo','Bota',180000,'kolos-yarumo.jpg'], ['Botas Kolos Micelio','Bota',170000,'kolos-micelio.jpg'], ['Botas Kolos Comando','Bota',250000,'kolos-comando.jpg'], ['Botas Kolos Agropecuario','Bota',170000,'kolos-agropecuario.jpg'], ['Botas Kolos Montaña','Bota',175000,'kolos-montana.jpg'], ['Botas Kolos Potro','Bota',200000,'kolos-potro.jpg'], ['Botas Don Kolos','Bota',220000,'kolos-don-kolos.jpg'], ['Botas Kolos Trocha','Bota',260000,'kolos-trocha.jpg'], ['Botas Kolos Nativa','Bota',240000,'kolos-nativa.jpg']];
  const colors = [['Negro','#171717'],['Café','#68452f'],['Miel','#bd8049'],['Marrón','#79513b'],['Verde oliva','#687044'],['Beige','#d9c5a9'],['Vino','#783849'],['Azul','#40566c']];
  const leather = [['Cuero vacuno','Incluido','cuero-vacuno.svg'],['Cuero napa','+$5.000','cuero-napa.svg'],['Gamuza','+$8.000','cuero-gamuza.svg'],['Charol','+$6.000','cuero-charol.svg'],['Texturizado','+$7.000','cuero-texturizado.svg']];
  const soles = [['Suela clásica','Incluida','suela-plana.svg'],['Antideslizante','+$5.000','suela-antideslizante.svg'],['Plataforma','+$12.000','suela-plataforma.svg'],['Liviana','+$8.000','suela-liviana.svg']];
  const laces = [['Sin cordón','Incluido','kolos-chapola.jpg'],['Cordón plano','+$3.000','cordon-plano.svg'],['Cordón redondo','+$3.000','cordon-redondo.svg'],['Elástico lateral','+$4.000','cordon-elastico.svg']];
  const cards=(items,name)=>items.map((x,i)=>`<label class="visual-option"><input type="radio" name="${name}" value="${x[0]}" ${i===0?'checked':''} required><img src="/catalog/${name==='modelChoice'?x[3]:x[2]}" alt="${escapeHtml(x[0])}"><span>${escapeHtml(x[0])}</span><small>${name==='modelChoice'?formatCurrency(x[2]):x[1]}</small></label>`).join('');
  return `
  <div class="customer-builder">
    <header class="builder-header"><img src="/logo-kolos.svg" alt="Kolos"><div><p class="eyebrow">KOLOS · BOTAS · PUNTO DE VENTA</p><h1>Diseña tu calzado</h1><p>Personaliza cada pieza con ayuda de tu asesor.</p></div><div class="advisor-chip"><span class="advisor-avatar">${escapeHtml((state.user.name||'A').slice(0,1).toUpperCase())}</span><span>Te atiende<br><b>${escapeHtml(state.user.name)}</b></span></div></header>
    <form id="orderForm" class="visual-builder"><div class="builder-main">
      <section class="visual-section"><div class="visual-section-title"><span>1</span><div><h2>Elige el modelo</h2><p>Selecciona una referencia de nuestra colección.</p></div></div><div class="visual-options model-options">${cards(products,'modelChoice')}</div><input type="hidden" name="model" value="${products[0][0]}"><input type="hidden" name="design" value="Personalizado por el cliente"><input type="hidden" name="price" id="basePrice" value="${products[0][2]}"></section>
      <section class="visual-section"><div class="visual-section-title"><span>2</span><div><h2>Tipo de cuero</h2><p>Selecciona la textura del material.</p></div></div><div class="visual-options">${cards(leather,'leather')}</div></section>
      <section class="visual-section"><div class="visual-section-title"><span>3</span><div><h2>Color del cuero</h2><p>Elige el tono principal.</p></div></div><div class="color-options">${colors.map((c,i)=>`<label class="color-option"><input type="radio" name="color" value="${c[0]}" ${i===0?'checked':''} required><span class="color-dot" style="--swatch:${c[1]}"></span><small>${c[0]}</small></label>`).join('')}</div></section>
      <section class="visual-section"><div class="visual-section-title"><span>4</span><div><h2>Tipo de suela</h2><p>Elige el estilo y la comodidad.</p></div></div><div class="visual-options">${cards(soles,'sole')}</div><label class="compact-field">Altura<select name="heel" required><option value="Plano">Plano · incluido</option><option value="3 cm">3 cm · +$5.000</option><option value="5 cm">5 cm · +$8.000</option></select></label></section>
      <section class="visual-section"><div class="visual-section-title"><span>5</span><div><h2>Cordones y accesorios</h2><p>Completa el diseño.</p></div></div><div class="visual-options">${cards(laces,'laces')}</div><div class="extras-visual"><label class="check-pill"><input type="checkbox" name="extras" value="Hebilla decorativa"> Hebilla +$4.000</label><label class="check-pill"><input type="checkbox" name="extras" value="Moño decorativo"> Moño +$4.000</label><label class="check-pill"><input type="checkbox" name="extras" value="Plantilla confort"> Plantilla confort +$3.000</label><label class="check-pill"><input type="checkbox" name="extras" value="Aplique especial"> Aplique +$5.000</label></div></section>
      <section class="visual-section"><div class="visual-section-title"><span>6</span><div><h2>Datos y entrega</h2><p>Completa los datos para registrar el pedido.</p></div></div><div class="form-grid three">
        <label>Nombre del cliente *<input name="customer" required placeholder="Nombre y apellido"></label><label>Teléfono / WhatsApp *<input name="phone" type="tel" required placeholder="300 1234567"></label><label>Correo electrónico<input name="email" type="email" placeholder="cliente@correo.com"></label>
        <label>Talla<select name="size" required>${Array.from({length:9},(_,i)=>`<option ${i===3?'selected':''}>${34+i}</option>`).join('')}</select></label><label>Cantidad<select name="quantity">${[1,2,3,4,5].map(n=>`<option>${n}</option>`).join('')}</select></label>
        <label>Entrega<select name="deliveryMethod" id="deliveryMethod" required><option value="tienda">Recoger en tienda · 3 días hábiles · Gratis</option><option value="pereira">Domicilio Pereira · 4 días hábiles · Gratis</option><option value="nacional">Envío nacional · 6 días hábiles · $18.000</option></select></label>
        <label>Medio de pago<select name="paymentMethod" required><option value="">Seleccionar</option><option>Efectivo</option><option>Transferencia / Nequi</option><option>Tarjeta débito / crédito</option><option>PSE (simulado)</option></select></label><label>Abono recibido (COP)<input name="deposit" type="number" min="0" step="1000" value="0"></label><label>Asesor que te atendió *<input name="salesperson" required value="${escapeHtml(state.user.name)}"></label>
        <label class="field-full" id="addressField" style="display:none">Dirección de entrega<input name="address" placeholder="Dirección, barrio y ciudad"></label><label class="field-full" id="shippingPaymentField" style="display:none"><span><input type="checkbox" name="shippingPaid" value="yes"> Confirmo el pago simulado del envío nacional ($18.000).</span></label>
        <label class="field-full">¿Cómo fue tu experiencia?<select name="survey" required><option value="">Selecciona una opción</option><option>Excelente</option><option>Buena</option><option>Regular</option><option>Podría mejorar</option></select></label><label class="field-full">Observaciones<textarea name="notes" placeholder="Detalles especiales del diseño..."></textarea></label>
      </div></section></div>
      <aside class="builder-preview"><div class="preview-sticky"><div class="preview-image-wrap"><span class="preview-label">TU DISEÑO</span><img id="shoePreview" src="/catalog/${products[0][3]}" alt="Vista previa del calzado"></div><h3>Resumen de tu diseño</h3><div id="designSummary" class="design-summary"><p>Modelo: ${products[0][0]}</p><p>Cuero: Cuero vacuno</p><p>Color: Negro</p><p>Suela: Suela clásica</p><p>Cordones: Sin cordón</p></div><div class="price-summary"><span>Total estimado del pedido</span><strong id="livePrice">${formatCurrency(products[0][2])}</strong><small id="priceBreakdown">Precio dinámico según las piezas</small></div><button class="btn btn-primary builder-submit" type="submit">Crear pedido →</button><p class="preview-footnote">El pedido se enviará a producción al confirmar.</p></div></aside>
    </form></div>`;
}

function renderOrders() {
  const orders = state.orders;
  return `
    <div class="page-heading"><div><p class="eyebrow">SEGUIMIENTO</p><h1>Todos los pedidos</h1><p>Consulta el estado y el avance de cada calzado personalizado.</p></div>${state.user.role === 'ventas' ? '<button class="btn btn-primary" data-action="nav" data-view="newOrder">＋ Nuevo pedido</button>' : ''}</div>
    <form id="orderSearchForm" class="toolbar"><input name="q" placeholder="Buscar por código o cliente..." value="${escapeHtml(state.orderSearch || '')}"><select name="status"><option value="all">Todos los estados</option><option value="materials" ${state.orderStatusFilter === 'materials' ? 'selected' : ''}>Pendiente de materiales</option><option value="production" ${state.orderStatusFilter === 'production' ? 'selected' : ''}>En producción</option><option value="ready" ${state.orderStatusFilter === 'ready' ? 'selected' : ''}>Listo para entregar</option><option value="delivered" ${state.orderStatusFilter === 'delivered' ? 'selected' : ''}>Entregado</option></select><button class="btn btn-secondary" type="submit">Buscar</button></form>
    <div id="ordersResult" class="order-cards">${renderOrderCards(orders)}</div>`;
}

function renderOrderCards(orders) {
  const query = (state.orderSearch || '').toLowerCase();
  const status = state.orderStatusFilter || 'all';
  const filtered = orders.filter((order) => {
    const matchesQuery = !query || `${order.code} ${order.customer} ${order.model}`.toLowerCase().includes(query);
    const matchesStatus = status === 'all' || order.status === status;
    return matchesQuery && matchesStatus;
  });
  if (!filtered.length) return emptyState('No encontramos pedidos','Prueba con otro código, nombre o estado.','⌕');
  return filtered.map((order) => {
    const badge = orderStatus(order);
    return `<article class="order-card"><div class="order-card-top"><div><h3>${escapeHtml(order.code)} · ${escapeHtml(order.model)}</h3><div class="customer">${escapeHtml(order.customer)} · ${escapeHtml(order.phone)}</div></div><span class="status ${badge.className}">${escapeHtml(badge.label)}</span></div><div class="order-card-details"><span>Talla ${escapeHtml(order.size)} · ${escapeHtml(order.color)}</span><span>Entrega: ${formatDate(order.dueDate)}</span><span>${order.quantity} par(es)</span>${order.price ? `<span>${formatCurrency(order.price)}</span>` : ''}</div><div class="order-card-bottom"><div class="progress-track"><div class="progress-fill" style="width:${progressPercent(order)}%"></div></div><button class="btn btn-outline btn-small" data-action="open-order" data-id="${order.id}">Ver pedido →</button></div></article>`;
  }).join('');
}

function renderMaterials() {
  const pending = state.orders.filter((order) => order.status === 'materials');
  return `<div class="page-heading"><div><p class="eyebrow">ALISTAMIENTO</p><h1>Preparación de materiales</h1><p>Verifica y separa la materia prima antes de enviar cada pedido a corte.</p></div></div>
    ${pending.length ? `<div class="order-cards">${pending.map((order) => `<article class="order-card"><div class="order-card-top"><div><h3>${escapeHtml(order.code)} · ${escapeHtml(order.model)}</h3><div class="customer">${escapeHtml(order.customer)} · Talla ${escapeHtml(order.size)} · ${escapeHtml(order.color)}</div></div><span class="status status-materials">Pendiente de materiales</span></div><div class="worker-specs">Cuero: ${escapeHtml(order.leather)} · Suela: ${escapeHtml(order.sole)} · Tacón: ${escapeHtml(order.heel)}<br>Cantidad: ${order.quantity} par(es)</div><form class="materials-form" data-order-id="${order.id}"><div class="material-list">${order.materials.map((material) => `<label class="material-check ${material.checked ? 'checked' : ''}"><input type="checkbox" data-material-id="${escapeHtml(material.id)}" ${material.checked ? 'checked' : ''}><span>${escapeHtml(material.label)}</span></label>`).join('')}</div><div class="order-card-bottom" style="margin-top:14px"><span class="help-text">Marca cada material cuando esté separado.</span><button class="btn btn-primary btn-small" type="submit">Confirmar y enviar a corte →</button></div></form></article>`).join('')}</div>` : emptyState('No hay pedidos pendientes de materiales','Los pedidos nuevos aparecerán aquí para su alistamiento.','◇')}`;
}

function renderOrderDetail() {
  const order = getOrder(state.currentOrderId);
  if (!order) return `${emptyState('Pedido no encontrado','Regresa al listado y selecciona un pedido.','⌕')}<div class="page-actions"><button class="btn btn-outline" data-action="nav" data-view="orders">Volver a pedidos</button></div>`;
  const badge = orderStatus(order);
  const canManage = ['ventas', 'produccion'].includes(state.user.role);
  const timeline = STAGES.map((stage, index) => {
    const record = (order.stageRecords || []).find((item) => item.stageIndex === index);
    const done = Boolean(record?.finishedAt);
    const current = order.status === 'production' && order.stageIndex === index;
    const detail = done ? `Finalizó ${formatDate(record.finishedAt, true)} · ${escapeHtml(record.finishedBy || '')}` : current ? (record?.startedAt ? `En proceso desde ${formatDate(record.startedAt, true)}` : 'Pendiente de iniciar') : 'Pendiente';
    return `<div class="timeline-item ${done ? 'done' : current ? 'current' : ''}"><span class="timeline-dot"></span><strong>${escapeHtml(stage.name)}</strong><span>${detail}</span></div>`;
  }).join('');
  const materialsBlock = order.status === 'materials' ? `<div class="detail-card"><h2>Materiales por separar</h2>${order.materials.map((material) => `<div class="material-check ${material.checked ? 'checked' : ''}"><input type="checkbox" disabled ${material.checked ? 'checked' : ''}><span>${escapeHtml(material.label)}</span></div>`).join('')}<p class="help-text">${order.materials.filter((item) => item.checked).length} de ${order.materials.length} materiales separados.</p></div>` : '';
  const actions = canManage ? `<div class="detail-card"><h2>Acciones del pedido</h2><div class="worker-actions"><button class="btn btn-outline" data-action="print-order" data-id="${order.id}">Imprimir orden de producción</button><button class="btn btn-secondary" data-action="notify-client" data-id="${order.id}">Notificar al cliente por WhatsApp</button>${order.status === 'ready' ? '<button class="btn btn-primary" data-action="deliver" data-id="' + order.id + '">Registrar entrega</button>' : ''}</div>${order.status === 'delivered' ? `<p class="help-text">Entregado el ${formatDate(order.deliveredAt, true)} por ${escapeHtml(order.deliveredBy || '')}.</p>` : ''}</div>` : '';
  const history = (order.history || []).slice(0, 10);
  return `<div class="page-heading"><div><p class="eyebrow">ORDEN DE PRODUCCIÓN</p><h1>${escapeHtml(order.code)}</h1><p>${escapeHtml(order.customer)} · Registrado ${formatDate(order.createdAt)}</p></div><div class="page-actions"><span class="status ${badge.className}">${escapeHtml(badge.label)}</span><button class="btn btn-outline btn-small" data-action="nav" data-view="orders">← Volver</button></div></div>
    <div class="detail-layout"><div>
      <section class="detail-card"><div class="detail-code">${escapeHtml(order.code)}</div><div class="detail-customer">${escapeHtml(order.customer)} · ${escapeHtml(order.phone)}</div><div class="detail-grid">
        ${detailField('Modelo', order.model)}${detailField('Diseño', order.design || 'Según referencia')}${detailField('Cordones', order.laces || 'No especificado')}${detailField('Talla', order.size)}${detailField('Tipo de cuero', order.leather)}${detailField('Color', order.color)}${detailField('Suela', order.sole)}${detailField('Tacón', order.heel)}${detailField('Cantidad', `${order.quantity} par(es)`)}${detailField('Fecha de entrega', formatDate(order.dueDate))}${detailField('Entrega', order.deliveryMethod === 'nacional' ? 'Envío nacional' : order.deliveryMethod === 'pereira' ? 'Domicilio urbano Pereira' : 'Recoge en tienda')}${detailField('Costo de envío', formatCurrency(order.deliveryFee || 0))}${detailField('Medio de pago', order.paymentMethod || 'No registrado')}${detailField('Asesor', order.salesperson || order.createdBy)}${detailField('Precio base', formatCurrency(order.priceBreakdown?.base || 0))}${detailField('Adicionales', formatCurrency((order.priceBreakdown?.leather || 0)+(order.priceBreakdown?.sole || 0)+(order.priceBreakdown?.heel || 0)+(order.priceBreakdown?.laces || 0)+(order.priceBreakdown?.extras || 0)))}${detailField('Dirección', order.address || 'No aplica')}${detailField('Precio por par', order.price ? formatCurrency(order.price) : 'No registrado')}${detailField('Total del pedido', formatCurrency(order.totalAmount || (order.price * order.quantity + (order.deliveryFee || 0))))}${detailField('Abono', formatCurrency(order.deposit || 0))}${detailField('Saldo', formatCurrency(order.balance || 0))}
      </div>${order.extras?.length ? `<div class="detail-field" style="margin-top:15px"><small>Detalles adicionales</small><strong>${order.extras.map(escapeHtml).join(', ')}</strong></div>` : ''}${order.notes ? `<div class="detail-field" style="margin-top:15px"><small>Observaciones</small><strong>${escapeHtml(order.notes)}</strong></div>` : ''}</section>
      ${materialsBlock}
      <section class="detail-card"><h2>Historial de actividad</h2><div class="history-list">${history.map((item) => `<div class="history-entry"><strong>${escapeHtml(item.event)}</strong><p>${escapeHtml(item.detail)} · ${escapeHtml(item.by || '')}</p><time>${formatDate(item.at, true)}</time></div>`).join('')}</div></section>
    </div><div>
      <section class="detail-card"><h2>Ruta de fabricación</h2><div class="progress-track" style="height:7px;margin:0 0 19px"><div class="progress-fill" style="width:${progressPercent(order)}%"></div></div><div class="timeline">${timeline}</div>${order.status === 'ready' ? '<p class="help-text">Todas las etapas fueron completadas. El pedido está listo para entrega.</p>' : ''}</section>
      ${actions}
    </div></div>`;
}

function detailField(label, value) {
  return `<div class="detail-field"><small>${escapeHtml(label)}</small><strong>${escapeHtml(value || '—')}</strong></div>`;
}

function renderStation() {
  const stageIndex = STAGES.findIndex((stage) => stage.station === state.user.station);
  const tasks = state.orders.filter((order) => order.status === 'production' && order.stageIndex === stageIndex);
  const activeCount = tasks.filter((order) => {
    const record = (order.stageRecords || []).find((item) => item.stageIndex === stageIndex);
    return record?.startedAt && !record?.finishedAt;
  }).length;
  return `<div class="station-banner"><p class="eyebrow">PANEL DEL OPERARIO</p><h1>${escapeHtml(state.user.station)}</h1><p>Tu trabajo es sencillo: revisa el pedido, inicia la etapa y márcala como finalizada cuando esté lista.</p></div>
    <div class="page-heading"><div><h1>Mis pedidos pendientes</h1><p>${tasks.length} pedido(s) en esta estación · ${activeCount} en proceso.</p></div><button class="btn btn-outline btn-small" data-action="refresh">Actualizar ↻</button></div>
    ${tasks.length ? `<div class="worker-grid">${tasks.map((order) => renderWorkerCard(order, stageIndex)).join('')}</div>` : emptyState('No tienes pedidos pendientes','Cuando producción envíe un pedido a tu estación, aparecerá aquí.','✓')}`;
}

function renderWorkerCard(order, stageIndex) {
  const record = (order.stageRecords || []).find((item) => item.stageIndex === stageIndex);
  const started = Boolean(record?.startedAt && !record?.finishedAt);
  return `<article class="worker-card ${started ? 'active-work' : ''}"><div class="order-card-top"><div><p class="eyebrow">${escapeHtml(order.code)}</p><h2>${escapeHtml(order.model)}</h2><div class="client">Cliente: ${escapeHtml(order.customer)}</div></div><span class="status ${started ? 'status-production' : 'status-materials'}">${started ? 'En proceso' : 'Por iniciar'}</span></div><div class="worker-specs"><b>Especificaciones</b><br>Talla: ${escapeHtml(order.size)} · Cantidad: ${order.quantity} par(es)<br>Cuero: ${escapeHtml(order.color)} · Suela: ${escapeHtml(order.sole)}<br>Fecha prometida: ${formatDate(order.dueDate)}${record?.startedAt ? `<br>Inicio: ${formatDate(record.startedAt, true)}` : ''}</div>
    <div class="worker-actions">${started ? `<label class="worker-note">Observaciones de esta etapa<textarea id="note-${order.id}" placeholder="Opcional: novedades o detalles del trabajo..."></textarea></label><button class="btn btn-primary" data-action="stage-finish" data-id="${order.id}">✓ Finalizar etapa</button>` : `<button class="btn btn-primary" data-action="stage-start" data-id="${order.id}">▶ Iniciar trabajo</button>`}</div></article>`;
}

function renderNotifications() {
  const items = state.notifications;
  return `<div class="page-heading"><div><p class="eyebrow">CENTRO DE AVISOS</p><h1>Notificaciones</h1><p>Actualizaciones de pedidos y cambios en producción.</p></div><button class="btn btn-outline btn-small" data-action="mark-notifications-read">Marcar todo como leído</button></div>
    <section class="panel"><div class="panel-body">${items.length ? `<div class="notification-list">${items.map((item) => `<div class="notification-item ${item.unread ? 'unread' : ''}"><strong>${escapeHtml(item.title)}</strong><p>${escapeHtml(item.message)}</p><time>${formatDate(item.createdAt, true)}</time>${item.orderCode ? `<div style="margin-top:7px"><button class="btn btn-outline btn-small" data-action="open-order" data-id="${escapeHtml(item.orderCode)}">Abrir pedido</button></div>` : ''}</div>`).join('')}</div>` : emptyState('No tienes notificaciones','Los avisos aparecerán aquí cuando cambie el estado de un pedido.','♧')}</div></section>`;
}

async function refreshData({ render = true, notify = true } = {}) {
  const data = await api('/api/bootstrap');
  const previous = new Set(state.notifications.map((item) => item.id));
  state.user = data.user;
  state.orders = data.orders || [];
  state.notifications = data.notifications || [];
  const newItems = state.notifications.filter((item) => !previous.has(item.id) && item.unread);
  if (notify && newItems.length) {
    newItems.forEach((item) => {
      showToast(item.title);
      if ('Notification' in window && Notification.permission === 'granted') {
        try { new Notification(item.title, { body: item.message, icon: '/icons/icon-192.png' }); } catch { /* browser may block notifications */ }
      }
    });
  }
  if (render) renderShell();
}

function showLogin() {
  app.innerHTML = LOGIN_MARKUP;
  const form = document.getElementById('loginForm');
  if (form) form.reset();
}

function logout(callApi = true) {
  const token = state.token;
  state.token = '';
  state.user = null;
  state.orders = [];
  state.notifications = [];
  localStorage.removeItem('kolos_token');
  if (state.polling) window.clearInterval(state.polling);
  state.polling = null;
  if (callApi && token) fetch('/api/logout', { method: 'POST', headers: { Authorization: `Bearer ${token}` } }).catch(() => {});
  showLogin();
}

async function login(form) {
  const formData = new FormData(form);
  const errorEl = document.getElementById('loginError');
  errorEl.textContent = '';
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  button.textContent = 'Ingresando…';
  try {
    const result = await api('/api/login', { method: 'POST', body: JSON.stringify({ username: formData.get('username'), password: formData.get('password') }) });
    state.token = result.token;
    localStorage.setItem('kolos_token', state.token);
    state.user = result.user;
    state.activeView = state.user.role === 'trabajador' ? 'station' : state.user.role === 'ventas' ? 'newOrder' : 'dashboard';
    await refreshData({ render: false, notify: false });
    renderShell();
    startPolling();
    if ('Notification' in window && Notification.permission === 'default') {
      // Permission is requested only after the user enables it from the install banner.
    }
  } catch (error) {
    errorEl.textContent = error.message;
    button.disabled = false;
    button.innerHTML = 'Ingresar <span aria-hidden="true">→</span>';
  }
}

function startPolling() {
  if (state.polling) window.clearInterval(state.polling);
  state.polling = window.setInterval(async () => {
    try {
      const currentView = state.activeView;
      const focused = document.activeElement;
      const editing = focused && ['INPUT', 'TEXTAREA', 'SELECT'].includes(focused.tagName);
      const safeToRender = !editing && !['newOrder', 'materials'].includes(currentView);
      await refreshData({ render: safeToRender, notify: true });
    } catch { /* network can be temporarily unavailable */ }
  }, 12000);
}

function printOrder(order) {
  const printArea = document.getElementById('printArea');
  const extras = order.extras?.length ? order.extras.join(', ') : 'Ninguno';
  const materials = (order.materials || []).map((item) => `<li>${escapeHtml(item.label)}</li>`).join('');
  const steps = STAGES.map((stage, index) => {
    const record = (order.stageRecords || []).find((item) => item.stageIndex === index);
    return `<li>${escapeHtml(stage.name)}: ${record?.finishedAt ? `Completado · ${formatDate(record.finishedAt, true)}` : 'Pendiente'}</li>`;
  }).join('');
  printArea.innerHTML = `<div class="print-head"><div class="print-brand">KOLOS<small>SHOES · CALZADO ARTESANAL</small></div><div class="print-code">${escapeHtml(order.code)}<small>Orden de producción · ${formatDate(order.createdAt)}</small></div></div>
    <h2 class="print-title">Ficha de fabricación de calzado personalizado</h2>
    <section class="print-section"><h3>Datos del cliente</h3><div class="print-grid">${printField('Cliente', order.customer)}${printField('Teléfono', order.phone)}${printField('Fecha de entrega', formatDate(order.dueDate))}${printField('Modalidad', order.deliveryMethod === 'nacional' ? 'Envío nacional' : order.deliveryMethod === 'pereira' ? 'Domicilio urbano Pereira' : 'Recoge en tienda')}${printField('Dirección', order.address || 'No aplica')}</div></section>
    <section class="print-section"><h3>Especificaciones del calzado</h3><div class="print-grid">${printField('Modelo', order.model)}${printField('Talla', order.size)}${printField('Cantidad', `${order.quantity} par(es)`)}${printField('Tipo de cuero', order.leather)}${printField('Color', order.color)}${printField('Suela', order.sole)}${printField('Tacón', order.heel)}${printField('Detalles adicionales', extras)}${printField('Precio por par', order.price ? formatCurrency(order.price) : 'No registrado')}${printField('Total del pedido', formatCurrency(order.totalAmount || (order.price * order.quantity + (order.deliveryFee || 0))))}${printField('Envío', formatCurrency(order.deliveryFee || 0))}${printField('Abono', formatCurrency(order.deposit || 0))}${printField('Saldo', formatCurrency(order.balance || 0))}</div>${order.notes ? `<p style="font-size:10px;line-height:1.5"><b>Observaciones:</b> ${escapeHtml(order.notes)}</p>` : ''}</section>
    <section class="print-section"><h3>Materiales para separar</h3><ul class="print-list">${materials}</ul></section>
    <section class="print-section"><h3>Control de etapas</h3><ol class="print-list">${steps}</ol></section>
    <div class="print-signatures"><div>Responsable de materiales</div><div>Responsable de producción</div></div>
    <div class="print-foot">Kolos · Cada pedido se fabrica según las especificaciones aprobadas por el cliente.</div>`;
  window.setTimeout(() => window.print(), 100);
}

function printField(label, value) {
  return `<div class="print-field"><small>${escapeHtml(label)}</small><strong>${escapeHtml(value || '—')}</strong></div>`;
}

function notifyCustomer(order) {
  let phone = String(order.phone || '').replace(/\D/g, '');
  if (phone.length === 10) phone = `57${phone}`;
  let statusMessage = 'está avanzando en nuestro proceso de fabricación';
  if (order.status === 'ready') statusMessage = 'está terminado y listo para entregar';
  if (order.status === 'delivered') statusMessage = 'fue registrado como entregado';
  const message = `Hola ${order.customer}, te contactamos de Kolos. Tu pedido ${order.code} (${order.model}) ${statusMessage}. ¡Gracias por confiar en nosotros!`;
  window.open(`https://wa.me/${phone}?text=${encodeURIComponent(message)}`, '_blank', 'noopener,noreferrer');
}

async function handleClick(event) {
  const button = event.target.closest('[data-action]');
  if (!button) return;
  const action = button.dataset.action;
  const id = button.dataset.id;
  try {
    if (action === 'nav') {
      state.activeView = button.dataset.view;
      if (state.activeView === 'notifications') {
        await api('/api/notifications/read', { method: 'POST', body: JSON.stringify({}) });
        state.notifications = state.notifications.map((item) => ({ ...item, unread: false }));
      }
      renderShell();
    }
    if (action === 'logout') logout(true);
    if (action === 'edit-profile') openProfileEditor();
    if (action === 'close-profile') document.getElementById('profileModal')?.remove();
    if (action === 'refresh') {
      button.disabled = true;
      await refreshData();
      showToast('Información actualizada.');
    }
    if (action === 'open-order') {
      state.currentOrderId = id;
      state.activeView = 'detail';
      renderShell();
    }
    if (action === 'print-order') {
      const order = getOrder(id);
      if (order) printOrder(order);
    }
    if (action === 'notify-client') {
      const order = getOrder(id);
      if (order) notifyCustomer(order);
    }
    if (action === 'stage-start') {
      button.disabled = true;
      await api(`/api/orders/${encodeURIComponent(id)}/stage/start`, { method: 'POST', body: JSON.stringify({}) });
      await refreshData();
      showToast('Etapa iniciada. ¡Buen trabajo!');
    }
    if (action === 'stage-finish') {
      const note = document.getElementById(`note-${id}`)?.value || '';
      button.disabled = true;
      await api(`/api/orders/${encodeURIComponent(id)}/stage/finish`, { method: 'POST', body: JSON.stringify({ notes: note }) });
      await refreshData();
      showToast('Etapa finalizada y pedido enviado al siguiente proceso.');
    }
    if (action === 'deliver') {
      const note = window.prompt('Observación de entrega (opcional):', '') || '';
      if (!window.confirm('¿Confirmas que el pedido fue entregado o despachado al cliente?')) return;
      await api(`/api/orders/${encodeURIComponent(id)}/deliver`, { method: 'POST', body: JSON.stringify({ notes: note }) });
      await refreshData();
      showToast('Entrega registrada correctamente.');
    }
    if (action === 'mark-notifications-read') {
      await api('/api/notifications/read', { method: 'POST', body: JSON.stringify({}) });
      state.notifications = state.notifications.map((item) => ({ ...item, unread: false }));
      renderShell();
      showToast('Notificaciones marcadas como leídas.');
    }
    if (action === 'install') {
      if (state.installPrompt) {
        state.installPrompt.prompt();
        await state.installPrompt.userChoice;
        state.installPrompt = null;
        renderShell();
      } else if (/iphone|ipad|ipod/i.test(navigator.userAgent)) {
        showToast('En Safari: toca Compartir y luego Añadir a pantalla de inicio.');
      }
    }
  } catch (error) {
    showToast(error.message, 'error');
    if (button) button.disabled = false;
  }
}

async function handleSubmit(event) {
  if (event.target.id === 'loginForm') {
    event.preventDefault();
    await login(event.target);
  }
  if (event.target.id === 'profileForm') {
    event.preventDefault();
    const form = event.target;
    const button = form.querySelector('button[type="submit"]');
    const error = document.getElementById('profileError');
    button.disabled = true; button.textContent = 'Guardando…';
    try {
      const payload = Object.fromEntries(new FormData(form).entries());
      const result = await api('/api/profile', { method: 'PATCH', body: JSON.stringify(payload) });
      state.user = result.user;
      document.getElementById('profileModal')?.remove();
      renderShell();
      showToast('Perfil actualizado correctamente.');
    } catch (err) {
      error.textContent = err.message;
      button.disabled = false; button.textContent = 'Guardar cambios';
    }
  }
  if (event.target.id === 'orderForm') {
    event.preventDefault();
    const form = event.target;
    const formData = new FormData(form);
    const extras = [...form.querySelectorAll('input[name="extras"]:checked')].map((input) => input.value);
    const payload = Object.fromEntries(formData.entries());
    payload.model = form.elements.model.value;
    const button = form.querySelector('button[type="submit"]');
    payload.price = Number(form.elements.price.value);
    payload.shippingPaid = form.elements.shippingPaid?.checked ? 'yes' : '';
    payload.model = form.elements.model.value;
    payload.shippingPaid = form.elements.shippingPaid?.checked ? 'yes' : '';
    payload.model = form.elements.model.value;
    payload.dueDate = estimateBusinessDays(form.elements.deliveryMethod.value === 'nacional' ? 6 : form.elements.deliveryMethod.value === 'pereira' ? 4 : 3);
    if (form.elements.deliveryMethod.value === 'nacional' && !form.elements.shippingPaid?.checked) { showToast('Confirma el pago simulado del envío de $18.000 para continuar.', 'error'); return; }
    payload.extras = extras;
    button.disabled = true;
    button.textContent = 'Guardando pedido…';
    try {
      const result = await api('/api/orders', { method: 'POST', body: JSON.stringify(payload) });
      await refreshData({ render: false, notify: false });
      state.currentOrderId = result.order.id;
      if (state.user.role === 'ventas') {
        state.activeView = 'newOrder'; renderShell();
        showToast(`Pedido ${result.order.code} registrado correctamente.`);
        window.setTimeout(() => printOrder(result.order), 350);
      } else {
        state.activeView = 'detail'; renderShell();
        showToast(`Pedido ${result.order.code} creado correctamente.`);
        window.setTimeout(() => printOrder(result.order), 450);
      }
    } catch (error) {
      showToast(error.message, 'error');
      button.disabled = false;
      button.textContent = 'Guardar pedido e imprimir →';
    }
  }
  if (event.target.id === 'orderSearchForm') {
    event.preventDefault();
    const formData = new FormData(event.target);
    state.orderSearch = String(formData.get('q') || '').trim();
    state.orderStatusFilter = String(formData.get('status') || 'all');
    const result = document.getElementById('ordersResult');
    if (result) result.innerHTML = renderOrderCards(state.orders);
  }
  if (event.target.classList.contains('materials-form')) {
    event.preventDefault();
    const form = event.target;
    const orderId = form.dataset.orderId;
    const checkedIds = [...form.querySelectorAll('input[data-material-id]:checked')].map((input) => input.dataset.materialId);
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      await api(`/api/orders/${encodeURIComponent(orderId)}/materials`, { method: 'PATCH', body: JSON.stringify({ checkedIds }) });
      await refreshData();
      showToast('Materiales confirmados. El pedido pasó a Corte.');
    } catch (error) {
      showToast(error.message, 'error');
      button.disabled = false;
    }
  }
}

function handleChange(event) {
  if (event.target.id === 'profileImageInput' && event.target.files?.[0]) {
    const file = event.target.files[0];
    if (!file.type.startsWith('image/')) { showToast('Selecciona una imagen válida.', 'error'); return; }
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const scale = Math.min(1, 600 / Math.max(img.width, img.height));
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        const data = canvas.toDataURL('image/jpeg', 0.72);
        document.getElementById('profilePhotoData').value = data;
        document.getElementById('profilePreview').innerHTML = `<img src="${data}" alt="Vista previa">`;
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  }
  if (event.target.id === 'deliveryMethod') {
    const field=document.getElementById('addressField');
    const pay=document.getElementById('shippingPaymentField');
    if(field) field.style.display=event.target.value==='tienda'?'none':'grid';
    if(pay) pay.style.display=event.target.value==='nacional'?'grid':'none';
  }
  if (event.target.closest('#orderForm')) updateLivePrice();
}

function updateLivePrice() {
  const form=document.getElementById('orderForm'); if(!form) return;
  const products=[['Botas Kolos Chapola',160000,'kolos-chapola.jpg'], ['Botas Kolos Cafeto',170000,'kolos-cafeto.jpg'], ['Botas Kolos Arriero',175000,'kolos-arriero.jpg'], ['Botas Kolos Sendero',160000,'kolos-sendero.jpg'], ['Botas Kolos Colino',175000,'kolos-colino.jpg'], ['Botas Kolos Yarumo',180000,'kolos-yarumo.jpg'], ['Botas Kolos Micelio',170000,'kolos-micelio.jpg'], ['Botas Kolos Comando',250000,'kolos-comando.jpg'], ['Botas Kolos Agropecuario',170000,'kolos-agropecuario.jpg'], ['Botas Kolos Montaña',175000,'kolos-montana.jpg'], ['Botas Kolos Potro',200000,'kolos-potro.jpg'], ['Botas Don Kolos',220000,'kolos-don-kolos.jpg'], ['Botas Kolos Trocha',260000,'kolos-trocha.jpg'], ['Botas Kolos Nativa',240000,'kolos-nativa.jpg']];
  const model=form.querySelector('[name="modelChoice"]:checked')?.value || products[0][0];
  const product=products.find(x=>x[0]===model)||products[0];
  const leather=form.querySelector('[name="leather"]:checked')?.value||'Cuero vacuno';
  const sole=form.querySelector('[name="sole"]:checked')?.value||'Suela clásica';
  const laces=form.querySelector('[name="laces"]:checked')?.value||'Sin cordón';
  const extras=[...form.querySelectorAll('[name="extras"]:checked')].map(x=>x.value);
  const add=(v)=>({'Cuero napa':5000,'Gamuza':8000,'Charol':6000,'Texturizado':7000,'Antideslizante':5000,'Plataforma':12000,'Liviana':8000,'Cordón plano':3000,'Cordón redondo':3000,'Elástico lateral':4000,'3 cm':5000,'5 cm':8000,'Hebilla decorativa':4000,'Moño decorativo':4000,'Plantilla confort':3000,'Aplique especial':5000}[v]||0);
  const heel=form.elements.heel.value;
  const extrasTotal=[leather,sole,laces,heel,...extras].reduce((s,v)=>s+add(v),0);
  const unit=product[1]+extrasTotal;
  form.elements.model.value=product[0]; form.elements.price.value=unit;
  const delivery=form.elements.deliveryMethod.value;
  const ship=delivery==='nacional'?18000:0;
  const qty=Number(form.elements.quantity.value||1);
  const total=unit*qty+ship;
  const price=document.getElementById('livePrice');
  const breakdown=document.getElementById('priceBreakdown');
  if(price) price.textContent=formatCurrency(total);
  if(breakdown) breakdown.textContent=`${formatCurrency(unit)} por par × ${qty}${ship?` + ${formatCurrency(ship)} envío`:''}`;
  const preview=document.getElementById('shoePreview');
  if(preview) preview.src=`/catalog/${product[2]}`;
  const summary=document.getElementById('designSummary');
  if(summary) summary.innerHTML=[`Modelo: ${product[0]}`,`Cuero: ${leather}`,`Color: ${form.querySelector('[name="color"]:checked')?.value||'Negro'}`,`Suela: ${sole}`,`Altura: ${heel}`,`Cordones: ${laces}`,`Detalles: ${extras.join(', ')||'Sin accesorios'}`].map(x=>`<p>${escapeHtml(x)}</p>`).join('');
  form.querySelectorAll('.visual-option').forEach(label=>label.classList.toggle('selected',!!label.querySelector('input:checked')));
  form.querySelectorAll('.color-option').forEach(label=>label.classList.toggle('selected',!!label.querySelector('input:checked')));
}

function showInstallBanner() {
  if (!state.user) return '';
  const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
  if (state.installPrompt || isIOS) {
    return `<div class="install-banner"><p><b>Instala Kolos en tu celular.</b><br>${isIOS ? 'En Safari, toca Compartir y selecciona “Añadir a pantalla de inicio”.' : 'Agrega el acceso directo para abrirla como una aplicación.'}</p><button class="btn btn-secondary btn-small" data-action="install">Instalar aplicación</button></div>`;
  }
  return '';
}

function attachGlobalEvents() {
  document.addEventListener('click', handleClick);
  document.addEventListener('submit', handleSubmit);
  document.addEventListener('change', handleChange);
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    state.installPrompt = event;
    if (state.user) renderShell();
  });
  window.addEventListener('appinstalled', () => {
    state.installPrompt = null;
    showToast('Kolos quedó instalada en tu dispositivo.');
  });
}

async function init() {
  attachGlobalEvents();
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
  if (state.token) {
    try {
      const data = await api('/api/bootstrap');
      state.user = data.user;
      state.orders = data.orders || [];
      state.notifications = data.notifications || [];
      state.activeView = state.user.role === 'trabajador' ? 'station' : state.user.role === 'ventas' ? 'newOrder' : 'dashboard';
      renderShell();
      startPolling();
      return;
    } catch { /* invalid or expired session; show login */ }
  }
  showLogin();
}

// Inject the install banner in the content area without changing each view template.
const originalRenderShell = renderShell;
renderShell = function wrappedRenderShell() {
  originalRenderShell();
  if (state.user?.role === 'ventas' && state.activeView === 'newOrder') updateLivePrice();
  const content = document.getElementById('viewContent');
  if (content && state.user && state.activeView !== 'newOrder' && state.activeView !== 'detail') {
    const banner = showInstallBanner();
    if (banner) content.insertAdjacentHTML('afterbegin', banner);
  }
};

init();
