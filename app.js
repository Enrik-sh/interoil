/**
 * app.js - logjika e frontend-it, komunikon me API-n te /api/*
 * Albanian Inter Oil sh.a
 */
const API = window.AIO_API_BASE || '';

const store = {
  token: localStorage.getItem('aio-token') || null,
  user: localStorage.getItem('aio-user') || null,
  brands: [],
  products: [],
  clients: [],
  bills: [],
  summary: { numri_faturave: 0, te_ardhura: 0, fitimi: 0, produktet_kryesore: [] },
  activeTab: 'brands',
  editingBrand: null,
  editingProduct: null,
  filters: { from: '', to: '', client: 'all' },
  loading: false
};

const TABS = {
  brands: { label: 'Markat', subtitle: 'Krijo marka, ngarko logon dhe menaxho katalogun.' },
  products: { label: 'Produktet', subtitle: 'Lidh produktet me marka dhe ruaj çmimet në lekë.' },
  bills: { label: 'Faturat', subtitle: 'Zgjidh klientin dhe produktet, pastaj printo faturën në A4.' },
  clients: { label: 'Klientët', subtitle: 'Regjistrohen automatikisht nga faturat, pa emra dublikatë.' },
  reports: { label: 'Raportet', subtitle: 'Filtro sipas datës, periudhës, klientit ose gjithë kohës.' },
  profit: { label: 'Fitimi', subtitle: 'Fitimi për një datë të caktuar ose për gjithë kohën.' }
};

const el = (id) => document.getElementById(id);
const loginScreen = el('loginScreen');
const dashboard = el('dashboard');
const workspace = el('workspace');
const toastNode = el('toast');

/* ------------------------------------------------------------------ */
/* Utilitete                                                           */
/* ------------------------------------------------------------------ */
const lek = (value) =>
  new Intl.NumberFormat('sq-AL', { style: 'currency', currency: 'ALL', maximumFractionDigits: 0 })
    .format(Number(value) || 0);

const dateAl = (value) => new Date(value).toLocaleDateString('sq-AL');
const esc = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])
  );

function toast(message, isError = false) {
  toastNode.textContent = message;
  toastNode.classList.toggle('error', isError);
  toastNode.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => toastNode.classList.remove('show'), 2600);
}

async function api(pathname, { method = 'GET', body, form } = {}) {
  const headers = {};
  if (store.token) headers.Authorization = `Bearer ${store.token}`;
  if (body) headers['Content-Type'] = 'application/json';

  const res = await fetch(`${API}/api${pathname}`, {
    method,
    headers,
    body: form ? form : body ? JSON.stringify(body) : undefined
  });

  if (res.status === 401) {
    logout(true);
    throw new Error('Sesioni ka skaduar. Hyr sërish.');
  }
  const data = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) throw new Error((data && data.gabim) || 'Gabim i papritur.');
  return data;
}

/* ------------------------------------------------------------------ */
/* Hyrja / dalja                                                       */
/* ------------------------------------------------------------------ */
el('togglePassword').addEventListener('click', () => {
  const input = el('password');
  const showing = input.type === 'text';
  input.type = showing ? 'password' : 'text';
  el('eyeOpen').classList.toggle('hidden', !showing);
  el('eyeClosed').classList.toggle('hidden', showing);
  el('togglePassword').setAttribute('aria-pressed', String(!showing));
  el('togglePassword').setAttribute('aria-label', showing ? 'Shfaq fjalëkalimin' : 'Fshih fjalëkalimin');
  input.focus();
});

el('loginForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const submit = el('loginSubmit');
  const error = el('loginError');
  error.textContent = '';
  submit.disabled = true;
  submit.textContent = 'Po hyn...';

  try {
    const data = await api('/login', {
      method: 'POST',
      body: { username: el('username').value.trim(), password: el('password').value }
    });
    store.token = data.token;
    store.user = data.perdoruesi;
    localStorage.setItem('aio-token', data.token);
    localStorage.setItem('aio-user', data.perdoruesi);
    el('loginForm').reset();
    await enterApp();
  } catch (err) {
    error.textContent = err.message;
  } finally {
    submit.disabled = false;
    submit.textContent = 'Hyr';
  }
});

el('logoutBtn').addEventListener('click', () => logout());

async function logout(silent = false) {
  if (!silent && store.token) {
    try { await api('/logout', { method: 'POST' }); } catch (_) { /* ignoro */ }
  }
  store.token = null;
  store.user = null;
  localStorage.removeItem('aio-token');
  localStorage.removeItem('aio-user');
  dashboard.classList.add('hidden');
  loginScreen.classList.remove('hidden');
  if (!silent) toast('Dolët nga sistemi.');
}

async function enterApp() {
  loginScreen.classList.add('hidden');
  dashboard.classList.remove('hidden');
  el('sessionUser').textContent = `Përdorues: ${store.user}`;
  el('statusPill').textContent = `Data: ${new Date().toLocaleDateString('sq-AL')}`;
  renderNav();
  await refresh();
}

/* ------------------------------------------------------------------ */
/* Te dhenat                                                           */
/* ------------------------------------------------------------------ */
function filterQuery() {
  const params = new URLSearchParams();
  if (store.filters.from) params.set('from', store.filters.from);
  if (store.filters.to) params.set('to', store.filters.to);
  if (store.filters.client !== 'all') params.set('client', store.filters.client);
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

async function refresh() {
  store.loading = true;
  render();
  try {
    const [brands, products, clients] = await Promise.all([
      api('/brands'),
      api('/products'),
      api('/clients')
    ]);
    store.brands = brands;
    store.products = products;
    store.clients = clients;

    if (['bills', 'reports', 'profit'].includes(store.activeTab)) {
      const qs = filterQuery();
      const [bills, summary] = await Promise.all([api(`/bills${qs}`), api(`/reports/summary${qs}`)]);
      store.bills = bills;
      store.summary = summary;
    }
  } catch (err) {
    toast(err.message, true);
  } finally {
    store.loading = false;
    render();
  }
}

/* ------------------------------------------------------------------ */
/* Navigimi                                                            */
/* ------------------------------------------------------------------ */
function renderNav() {
  el('navTabs').innerHTML = Object.entries(TABS)
    .map(
      ([key, meta]) => `
      <button class="tab-btn ${store.activeTab === key ? 'active' : ''}" data-tab="${key}">
        <span>${meta.label}</span><span>⬺</span>
      </button>`
    )
    .join('');

  el('navTabs').querySelectorAll('.tab-btn').forEach((btn) =>
    btn.addEventListener('click', async () => {
      store.activeTab = btn.dataset.tab;
      renderNav();
      await refresh();
    })
  );
}

/* ------------------------------------------------------------------ */
/* Pamjet                                                              */
/* ------------------------------------------------------------------ */
const skeleton = (rows = 3) =>
  `<div class="skeleton">${Array.from({ length: rows }, () => '<div class="skeleton-row"></div>').join('')}</div>`;

function viewBrands() {
  const editing = store.brands.find((b) => b.id === store.editingBrand);
  return `
    <section class="surface">
      <div class="surface-header">
        <h3>${editing ? 'Përditëso markën' : 'Krijo markë të re'}</h3>
        <p>Emri është i detyrueshëm, foto e markës është opsionale.</p>
      </div>
      <div class="surface-body">
        <form class="stack" id="brandForm">
          <div class="field">
            <label for="brandName">Emri i markës</label>
            <input id="brandName" name="name" value="${esc(editing?.name || '')}" placeholder="Shembull: Castrol" />
          </div>
          <div class="field">
            <label for="brandPhoto">Foto e markës</label>
            <input id="brandPhoto" name="photo" type="file" accept="image/*" />
          </div>
          <div class="inline">
            <button class="button" type="submit">${editing ? 'Ruaj ndryshimet' : 'Ruaj markën'}</button>
            ${editing ? '<button class="ghost-btn" type="button" data-cancel="brand">Anulo</button>' : ''}
          </div>
        </form>
      </div>
    </section>

    <section class="surface">
      <div class="surface-header">
        <h3>Lista e markave</h3>
        <p>${store.brands.length} marka në sistem.</p>
      </div>
      <div class="surface-body">
        ${store.loading ? skeleton() : store.brands.length
      ? `<div class="listing">${store.brands
        .map((brand) => {
          const count = store.products.filter((p) => p.brand_id === brand.id).length;
          return `
                  <div class="item-row">
                    ${brand.photo
              ? `<img class="thumb" src="${esc(brand.photo)}" alt="${esc(brand.name)}" />`
              : `<div class="thumb">${esc(brand.name.slice(0, 2).toUpperCase())}</div>`}
                    <div>
                      <h4>${esc(brand.name)}</h4>
                      <p>${count} produkte të lidhura</p>
                    </div>
                    <div class="row-actions">
                      <button class="ghost-btn" data-edit-brand="${brand.id}">Ndrysho</button>
                      <button class="ghost-btn danger" data-del-brand="${brand.id}">Fshi</button>
                    </div>
                  </div>`;
        })
        .join('')}</div>`
      : `<div class="empty"><strong>Nuk ka marka ende</strong>Fillo duke shtuar markën e parë në formën majtas.</div>`}
      </div>
    </section>`;
}

function viewProducts() {
  const editing = store.products.find((p) => p.id === store.editingProduct);
  return `
    <section class="surface">
      <div class="surface-header">
        <h3>${editing ? 'Përditëso produktin' : 'Krijo produkt të ri'}</h3>
        <p>Kostoja përdoret vetëm për të llogaritur fitimin.</p>
      </div>
      <div class="surface-body">
        <form class="stack" id="productForm">
          <div class="field">
            <label for="productName">Emri i produktit</label>
            <input id="productName" value="${esc(editing?.name || '')}" placeholder="Shembull: Castrol Edge 5W-30 4L" />
          </div>
          <div class="field">
            <label for="productBrand">Marka</label>
            <select id="productBrand">
              <option value="">Zgjidh markën</option>
              ${store.brands
      .map((b) => `<option value="${b.id}" ${editing?.brand_id === b.id ? 'selected' : ''}>${esc(b.name)}</option>`)
      .join('')}
            </select>
          </div>
          <div class="split">
            <div class="field">
              <label for="productPrice">Çmimi (Lek)</label>
              <input id="productPrice" type="number" min="1" value="${editing?.price ?? ''}" />
            </div>
            <div class="field">
              <label for="productCost">Kostoja (Lek)</label>
              <input id="productCost" type="number" min="0" value="${editing?.cost ?? ''}" />
            </div>
          </div>
          <div class="inline">
            <button class="button" type="submit">${editing ? 'Ruaj ndryshimet' : 'Ruaj produktin'}</button>
            ${editing ? '<button class="ghost-btn" type="button" data-cancel="product">Anulo</button>' : ''}
          </div>
        </form>
      </div>
    </section>

    <section class="surface">
      <div class="surface-header">
        <h3>Katalogu i produkteve</h3>
        <p>${store.products.length} produkte të regjistruara.</p>
      </div>
      <div class="surface-body">
        ${store.loading ? skeleton() : store.products.length
      ? `<div class="table-wrap">
              <div class="table-row head"><div>Produkti</div><div>Marka</div><div>Çmimi</div><div>Veprime</div></div>
              ${store.products
        .map(
          (p) => `
                <div class="table-row">
                  <div><strong>${esc(p.name)}</strong></div>
                  <div class="detail">${esc(p.brand_name)}</div>
                  <div>${lek(p.price)}</div>
                  <div class="row-actions">
                    <button class="ghost-btn" data-edit-product="${p.id}">Ndrysho</button>
                    <button class="ghost-btn danger" data-del-product="${p.id}">Fshi</button>
                  </div>
                </div>`
        )
        .join('')}
             </div>`
      : `<div class="empty"><strong>Katalogu është bosh</strong>${store.brands.length ? 'Shto produktin e parë.' : 'Krijo një markë më parë, pastaj shto produkte.'}</div>`}
      </div>
    </section>`;
}

function viewBills() {
  return `
    <section class="surface">
      <div class="surface-header">
        <h3>Krijo faturë të re</h3>
        <p>Emri i klientit sugjerohet automatikisht nga klientët ekzistues.</p>
      </div>
      <div class="surface-body">
        <form class="stack" id="billForm">
          <div class="field">
            <label for="billClient">Emri i plotë i klientit</label>
            <input id="billClient" list="clientSuggestions" autocomplete="off" placeholder="Shkruaj emrin" />
            <datalist id="clientSuggestions">
              ${store.clients.map((c) => `<option value="${esc(c.name)}"></option>`).join('')}
            </datalist>
          </div>
          <div class="bill-lines" id="billLines"></div>
          <button type="button" class="ghost-btn" id="addBillLine">+ Shto produkt tjetër</button>
          <div class="summary-box">
            <span>Totali i faturës</span>
            <strong id="billTotal">${lek(0)}</strong>
          </div>
          <button class="button" type="submit" id="billSubmit">Printo faturën</button>
        </form>
      </div>
    </section>

    <section class="surface">
      <div class="surface-header">
        <h3>Faturat e fundit</h3>
        <p>Çdo faturë e printuar ruhet automatikisht te raportet.</p>
      </div>
      <div class="surface-body">
        ${store.loading ? skeleton() : store.bills.length
      ? `<div class="listing">${store.bills
        .slice(0, 6)
        .map(
          (bill) => `
              <div class="item-row plain">
                <div>
                  <h4>${esc(bill.client_name)}</h4>
                  <p>${dateAl(bill.bill_date)} · ${bill.items.length} produkte · ${lek(bill.total)}</p>
                </div>
                <button class="ghost-btn" data-print-bill="${bill.id}">Printo sërish</button>
              </div>`
        )
        .join('')}</div>`
      : `<div class="empty"><strong>Pa fatura</strong>Krijo faturën e parë dhe do shfaqet këtu.</div>`}
      </div>
    </section>`;
}

function viewClients() {
  return `
    <section class="surface wide">
      <div class="surface-header">
        <h3>Klientët e regjistruar</h3>
        <p>${store.clients.length} klientë unikë. Emrat ruhen vetëm një herë.</p>
      </div>
      <div class="surface-body">
        ${store.loading ? skeleton(4) : store.clients.length
      ? `<div class="table-wrap">
              <div class="table-row head"><div>Klienti</div><div>Fatura</div><div>Totali</div><div>Fatura e fundit</div></div>
              ${store.clients
        .map(
          (c) => `
                <div class="table-row">
                  <div><strong>${esc(c.name)}</strong></div>
                  <div class="detail">${c.bill_count}</div>
                  <div>${lek(c.spent)}</div>
                  <div class="detail">${c.last_bill ? dateAl(c.last_bill) : 'Pa faturë'}</div>
                </div>`
        )
        .join('')}
             </div>`
      : `<div class="empty"><strong>Pa klientë</strong>Klienti regjistrohet automatikisht sapo pret faturën e parë.</div>`}
      </div>
    </section>`;
}

function filtersMarkup() {
  return `
    <div class="split" id="reportFilters">
      <div class="field"><label for="reportFrom">Nga data</label><input type="date" id="reportFrom" value="${store.filters.from}" /></div>
      <div class="field"><label for="reportTo">Deri më</label><input type="date" id="reportTo" value="${store.filters.to}" /></div>
      <div class="field">
        <label for="reportClient">Klienti</label>
        <select id="reportClient">
          <option value="all">Të gjithë klientët</option>
          ${store.clients
      .map((c) => `<option value="${esc(c.name)}" ${store.filters.client === c.name ? 'selected' : ''}>${esc(c.name)}</option>`)
      .join('')}
        </select>
      </div>
      <div class="field" style="display:flex; align-items:flex-end;">
        <button type="button" class="ghost-btn" id="allTimeBtn">Gjithë kohës</button>
      </div>
    </div>`;
}

function viewReports() {
  return `
    <section class="surface wide">
      <div class="surface-header">
        <h3>Raporti i faturave</h3>
        <p>Zgjidh një datë, një periudhë, një klient, ose hiq filtrat për gjithë kohën.</p>
      </div>
      <div class="surface-body stack">
        ${filtersMarkup()}
        ${store.loading ? skeleton(4) : store.bills.length
      ? `<div class="table-wrap">
              <div class="table-row head"><div>Klienti</div><div>Data</div><div>Totali</div><div>Produktet</div><div>Veprime</div></div>
              ${store.bills
        .map(
          (bill) => `
                <div class="table-row">
                  <div><strong>${esc(bill.client_name)}</strong></div>
                  <div class="detail">${dateAl(bill.bill_date)}</div>
                  <div>${lek(bill.total)}</div>
                  <div class="detail">${bill.items.map((i) => `${esc(i.name)} x${i.quantity}`).join(', ')}</div>
                  <div><button class="ghost-btn" data-print-bill="${bill.id}">Printo</button></div>
                </div>`
        )
        .join('')}
             </div>
             <div class="summary-box"><span>Të ardhura për filtrat aktivë</span><strong>${lek(store.summary.te_ardhura)}</strong></div>`
      : `<div class="empty"><strong>Pa rezultate</strong>Nuk ka fatura për filtrat e zgjedhur.</div>`}
      </div>
    </section>`;
}

function viewProfit() {
  const top = store.summary.produktet_kryesore || [];
  return `
    <section class="surface wide">
      <div class="surface-header">
        <h3>Fitimi</h3>
        <p>Llogaritet si diferenca mes çmimit të shitjes dhe kostos, sipas filtrave.</p>
      </div>
      <div class="surface-body stack">
        ${filtersMarkup()}
        <div class="split">
          <div class="summary-box"><span>Fitimi</span><strong>${lek(store.summary.fitimi)}</strong></div>
          <div class="summary-box" style="background: var(--panel-2); color: var(--text);"><span>Të ardhura</span><strong>${lek(store.summary.te_ardhura)}</strong></div>
          <div class="summary-box" style="background: var(--panel-2); color: var(--text);"><span>Fatura</span><strong>${store.summary.numri_faturave}</strong></div>
        </div>
        ${top.length
      ? `<div class="table-wrap">
              <div class="table-row head"><div>Produkti</div><div>Sasia</div><div>Shitje</div><div></div></div>
              ${top
        .map(
          (p) => `
                <div class="table-row">
                  <div><strong>${esc(p.name)}</strong></div>
                  <div class="detail">${p.sasia}</div>
                  <div>${lek(p.shitje)}</div>
                  <div></div>
                </div>`
        )
        .join('')}
             </div>`
      : `<div class="empty"><strong>Pa të dhëna</strong>Fitimi shfaqet sapo të printohet faturë e parë.</div>`}
      </div>
    </section>`;
}

/* ------------------------------------------------------------------ */
/* Render dhe eventet                                                  */
/* ------------------------------------------------------------------ */
function render() {
  if (!store.token) return;
  el('pageTitle').textContent = TABS[store.activeTab].label;
  el('pageSubtitle').textContent = TABS[store.activeTab].subtitle;

  const views = {
    brands: viewBrands,
    products: viewProducts,
    bills: viewBills,
    clients: viewClients,
    reports: viewReports,
    profit: viewProfit
  };
  workspace.innerHTML = views[store.activeTab]();
  bindEvents();
}

function bindEvents() {
  workspace.querySelectorAll('[data-cancel]').forEach((btn) =>
    btn.addEventListener('click', () => {
      store.editingBrand = null;
      store.editingProduct = null;
      render();
    })
  );

  workspace.querySelectorAll('[data-edit-brand]').forEach((btn) =>
    btn.addEventListener('click', () => {
      store.editingBrand = Number(btn.dataset.editBrand);
      render();
    })
  );

  workspace.querySelectorAll('[data-del-brand]').forEach((btn) =>
    btn.addEventListener('click', async () => {
      if (!confirm('Të fshihet kjo markë?')) return;
      try {
        await api(`/brands/${btn.dataset.delBrand}`, { method: 'DELETE' });
        toast('Marka u fshi.');
        await refresh();
      } catch (err) {
        toast(err.message, true);
      }
    })
  );

  workspace.querySelectorAll('[data-edit-product]').forEach((btn) =>
    btn.addEventListener('click', () => {
      store.editingProduct = Number(btn.dataset.editProduct);
      render();
    })
  );

  workspace.querySelectorAll('[data-del-product]').forEach((btn) =>
    btn.addEventListener('click', async () => {
      if (!confirm('Të fshihet ky produkt?')) return;
      try {
        await api(`/products/${btn.dataset.delProduct}`, { method: 'DELETE' });
        toast('Produkti u fshi.');
        await refresh();
      } catch (err) {
        toast(err.message, true);
      }
    })
  );

  workspace.querySelectorAll('[data-print-bill]').forEach((btn) =>
    btn.addEventListener('click', async () => {
      try {
        const bill = await api(`/bills/${btn.dataset.printBill}`);
        printBill(bill);
      } catch (err) {
        toast(err.message, true);
      }
    })
  );

  const brandForm = el('brandForm');
  if (brandForm) brandForm.addEventListener('submit', submitBrand);

  const productForm = el('productForm');
  if (productForm) productForm.addEventListener('submit', submitProduct);

  const billForm = el('billForm');
  if (billForm) {
    el('addBillLine').addEventListener('click', () => addBillLine());
    billForm.addEventListener('submit', submitBill);
    addBillLine();

    const clientInput = el('billClient');
    if (clientInput) {
      clientInput.addEventListener('input', async () => {
        const q = clientInput.value.trim();
        if (q.length >= 1) {
          try {
            const suggestions = await api(`/clients/suggest?q=${encodeURIComponent(q)}`);
            const datalist = el('clientList');
            if (datalist && suggestions.length) {
              datalist.innerHTML = suggestions.map((name) => `<option value="${esc(name)}"></option>`).join('');
            }
          } catch (_) { }
        }
      });
    }
  }

  const filters = el('reportFilters');
  if (filters) {
    filters.addEventListener('change', async () => {
      store.filters.from = el('reportFrom').value;
      store.filters.to = el('reportTo').value;
      store.filters.client = el('reportClient').value;
      await refresh();
    });
    el('allTimeBtn').addEventListener('click', async () => {
      store.filters = { from: '', to: '', client: 'all' };
      await refresh();
    });
  }
}

async function submitBrand(event) {
  event.preventDefault();
  const name = el('brandName').value.trim();
  if (!name) return toast('Shkruaj emrin e markës.', true);

  const form = new FormData();
  form.append('name', name);
  const file = el('brandPhoto').files[0];
  if (file) form.append('photo', file);

  try {
    const editingId = store.editingBrand;
    await api(editingId ? `/brands/${editingId}` : '/brands', {
      method: editingId ? 'PUT' : 'POST',
      form
    });
    store.editingBrand = null;
    toast(editingId ? 'Marka u përditësua.' : 'Marka u ruajt.');
    await refresh();
  } catch (err) {
    toast(err.message, true);
  }
}

async function submitProduct(event) {
  event.preventDefault();
  const payload = {
    name: el('productName').value.trim(),
    brand_id: Number(el('productBrand').value),
    price: Number(el('productPrice').value),
    cost: Number(el('productCost').value || 0)
  };
  if (!payload.name || !payload.brand_id || !payload.price) {
    return toast('Plotëso emrin, markën dhe çmimin.', true);
  }

  try {
    const editingId = store.editingProduct;
    await api(editingId ? `/products/${editingId}` : '/products', {
      method: editingId ? 'PUT' : 'POST',
      body: payload
    });
    store.editingProduct = null;
    toast(editingId ? 'Produkti u përditësua.' : 'Produkti u ruajt.');
    await refresh();
  } catch (err) {
    toast(err.message, true);
  }
}

function addBillLine() {
  const wrap = el('billLines');
  if (!wrap) return;
  const row = document.createElement('div');
  row.className = 'bill-line';
  row.innerHTML = `
    <div class="field">
      <label>Produkti</label>
      <select data-role="product">
        <option value="">Zgjidh produktin</option>
        ${store.products.map((p) => `<option value="${p.id}">${esc(p.name)} · ${lek(p.price)}</option>`).join('')}
      </select>
    </div>
    <div class="field">
      <label>Sasia</label>
      <input data-role="qty" type="number" min="1" value="1" />
    </div>
    <button type="button" class="ghost-btn danger" data-role="remove" aria-label="Hiq rreshtin">Hiq</button>`;
  wrap.appendChild(row);

  row.querySelector('[data-role="remove"]').addEventListener('click', () => {
    if (wrap.children.length === 1) return toast('Fatura duhet të ketë të paktën një produkt.', true);
    row.remove();
    updateBillTotal();
  });
  row.querySelectorAll('select, input').forEach((node) => node.addEventListener('input', updateBillTotal));
  updateBillTotal();
}

function collectBillLines() {
  return [...document.querySelectorAll('.bill-line')]
    .map((row) => ({
      product_id: Number(row.querySelector('[data-role="product"]').value),
      quantity: Number(row.querySelector('[data-role="qty"]').value)
    }))
    .filter((line) => line.product_id && line.quantity > 0);
}

function updateBillTotal() {
  const node = el('billTotal');
  if (!node) return;
  const total = collectBillLines().reduce((sum, line) => {
    const product = store.products.find((p) => p.id === line.product_id);
    return sum + (product ? product.price * line.quantity : 0);
  }, 0);
  node.textContent = lek(total);
}

async function submitBill(event) {
  event.preventDefault();
  const client = el('billClient').value.trim();
  const items = collectBillLines();
  if (!client) return toast('Shkruaj emrin e plotë të klientit.', true);
  if (!items.length) return toast('Shto të paktën një produkt.', true);

  const submit = el('billSubmit');
  submit.disabled = true;
  submit.textContent = 'Po ruhet...';

  // Synchronously open print window to prevent browser popup blockers
  let printWin = null;
  try {
    printWin = window.open('', '_blank', 'width=900,height=760');
    if (printWin) {
      printWin.document.write('<!DOCTYPE html><html><head><title>Fatura</title></head><body style="font-family:sans-serif;padding:30px;color:#333;">Po përgatitet fatura për printim...</body></html>');
    }
  } catch (_) { }

  try {
    const bill = await api('/bills', { method: 'POST', body: { client_name: client, items } });

    // Clear bill form inputs
    el('billClient').value = '';
    const container = el('billLines');
    if (container) container.innerHTML = '';
    addBillLine();
    updateBillTotal();

    // Trigger printing
    printBill(bill, printWin);
    toast('Fatura u ruajt me sukses te Raportet dhe Klientët, si dhe u dërgua për printim!');

    // Refresh store data so Reports and Clients tabs update immediately
    await refresh();
  } catch (err) {
    if (printWin && !printWin.closed) printWin.close();
    toast(err.message, true);
  } finally {
    submit.disabled = false;
    submit.textContent = 'Printo faturën';
  }
}

/* ------------------------------------------------------------------ */
/* Printimi A4                                                         */
/* ------------------------------------------------------------------ */
function printBill(bill, preOpenedWindow = null) {
  const rows = bill.items
    .map(
      (item) => `
    <tr>
      <td>${esc(item.name)}</td>
      <td class="num">${item.quantity}</td>
      <td class="num">${lek(item.price)}</td>
      <td class="num">${lek(item.total)}</td>
    </tr>`
    )
    .join('');

  const html = `<!DOCTYPE html>
<html lang="sq"><head><meta charset="utf-8" />
<title>Fatura #${bill.id} - ${esc(bill.client_name)} - ${dateAl(bill.bill_date)}</title>
<style>
  @page { size: A4; margin: 18mm; }
  body { font-family: Inter, Arial, sans-serif; color: #2b2117; margin: 0; padding: 20px; }
  header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #c98a3c; padding-bottom: 14px; }
  h1 { margin: 0; font-size: 24px; letter-spacing: -0.02em; }
  .sub { color: #6d5946; font-size: 13px; margin-top: 6px; }
  .meta { text-align: right; font-size: 13px; color: #4a3b2d; line-height: 1.7; }
  table { width: 100%; border-collapse: collapse; margin-top: 26px; font-size: 14px; }
  th, td { border: 1px solid #ddcbb2; padding: 10px 12px; text-align: left; }
  th { background: #f7ecdd; text-transform: uppercase; font-size: 11px; letter-spacing: 0.08em; }
  td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; }
  .total { margin-top: 22px; text-align: right; font-size: 20px; font-weight: 700; }
  footer { margin-top: 48px; display: flex; justify-content: space-between; font-size: 12px; color: #6d5946; }
  .sign { border-top: 1px solid #b9a389; padding-top: 8px; width: 200px; text-align: center; }
</style></head>
<body>
  <header>
    <div>
      <h1>Albanian Inter Oil sh.a</h1>
      <div class="sub">Furnizim me vajra dhe lubrifikantë</div>
    </div>
    <div class="meta">
      <div><strong>Faturë nr. #${bill.id}</strong></div>
      <div>Data: ${dateAl(bill.bill_date)}</div>
      <div>Klienti: <strong>${esc(bill.client_name)}</strong></div>
    </div>
  </header>
  <table>
    <thead><tr><th>Produkti</th><th class="num">Sasia</th><th class="num">Çmimi</th><th class="num">Totali</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>
  <div class="total">Totali për pagesë: ${lek(bill.total)}</div>
  <footer>
    <div class="sign">Furnitori</div>
    <div class="sign">Klienti</div>
  </footer>
  <script>window.onload = function() { window.print(); };<\/script>
</body></html>`;

  let targetWin = preOpenedWindow;
  if (!targetWin || targetWin.closed) {
    try {
      targetWin = window.open('', '_blank', 'width=900,height=760');
    } catch (_) { }
  }

  if (targetWin && !targetWin.closed) {
    targetWin.document.open();
    targetWin.document.write(html);
    targetWin.document.close();
  } else {
    // Hidden iframe fallback if popup was blocked by browser
    let iframe = document.getElementById('printIframe');
    if (!iframe) {
      iframe = document.createElement('iframe');
      iframe.id = 'printIframe';
      iframe.style.position = 'fixed';
      iframe.style.right = '0';
      iframe.style.bottom = '0';
      iframe.style.width = '0';
      iframe.style.height = '0';
      iframe.style.border = '0';
      document.body.appendChild(iframe);
    }
    const doc = iframe.contentWindow.document;
    doc.open();
    doc.write(html);
    doc.close();
    setTimeout(() => {
      iframe.contentWindow.focus();
      iframe.contentWindow.print();
    }, 300);
  }
}

/* ------------------------------------------------------------------ */
/* Nisja                                                               */
/* ------------------------------------------------------------------ */
(async function boot() {
  if (!store.token) return;
  try {
    const me = await api('/me');
    store.user = me.perdoruesi;
    await enterApp();
  } catch (_) {
    logout(true);
  }
})();