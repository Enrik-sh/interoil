/**
 * server.js - REST API per Albanian Inter Oil sh.a
 * Marka, produkte, fatura, kliente, raporte, fitim.
 */
const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const multer = require('multer');
const { getDb, initDb, normalizeName } = require('./db');

const app = express();
const PORT = process.env.PORT || 4000;
const UPLOAD_DIR = path.join(__dirname, 'uploads');
if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });

/* ------------------------------------------------------------------ */
/* Autentikim                                                          */
/* ------------------------------------------------------------------ */
const USER = {
  username: process.env.AIO_USER || 'Erald',
  password: process.env.AIO_PASS || 'Erald'
};
const sessions = new Map(); // token -> { username, createdAt }
const SESSION_TTL = 1000 * 60 * 60 * 12; // 12 ore

function auth(req, res, next) {
  const token = String(req.headers.authorization || '').replace('Bearer ', '');
  const session = sessions.get(token);
  if (!session) return res.status(401).json({ gabim: 'Nuk jeni i identifikuar.' });
  if (Date.now() - session.createdAt > SESSION_TTL) {
    sessions.delete(token);
    return res.status(401).json({ gabim: 'Sesioni ka skaduar. Hyr sërish.' });
  }
  req.user = session;
  next();
}

/* ------------------------------------------------------------------ */
/* Middleware                                                          */
/* ------------------------------------------------------------------ */
app.use(express.json({ limit: '2mb' }));
app.use('/uploads', express.static(UPLOAD_DIR));
app.use(express.static(path.join(__dirname, 'public')));

// Serve index.html from root directory (not public)
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});
app.get('/styles.css', (req, res) => {
  res.sendFile(path.join(__dirname, 'styles.css'));
});
app.get('/app.js', (req, res) => {
  res.sendFile(path.join(__dirname, 'app.js'));
});

const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, UPLOAD_DIR),
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase() || '.png';
      cb(null, `${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ext}`);
    }
  }),
  limits: { fileSize: 4 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (!/^image\//.test(file.mimetype)) return cb(new Error('Vetëm foto lejohen.'));
    cb(null, true);
  }
});

const toInt = (value) => {
  const n = Math.round(Number(value));
  return Number.isFinite(n) ? n : 0;
};

/* ------------------------------------------------------------------ */
/* Auth routes                                                         */
/* ------------------------------------------------------------------ */
app.post('/api/login', (req, res) => {
  const { username, password } = req.body || {};
  if (username !== USER.username || password !== USER.password) {
    return res.status(401).json({ gabim: 'Username ose fjalkalimi nuk është i saktë.' });
  }
  const token = crypto.randomBytes(24).toString('hex');
  sessions.set(token, { username, createdAt: Date.now() });
  res.json({ token, perdoruesi: username });
});

app.post('/api/logout', auth, (req, res) => {
  const token = String(req.headers.authorization || '').replace('Bearer ', '');
  sessions.delete(token);
  res.json({ ok: true });
});

app.get('/api/me', auth, (req, res) => res.json({ perdoruesi: req.user.username }));

/* ------------------------------------------------------------------ */
/* Marka                                                               */
/* ------------------------------------------------------------------ */
app.get('/api/brands', auth, (req, res) => {
  const db = getDb();
  res.json(db.prepare('SELECT * FROM brands ORDER BY name COLLATE NOCASE').all());
});

app.post('/api/brands', auth, upload.single('photo'), (req, res) => {
  const db = getDb();
  const name = String(req.body.name || '').trim();
  if (!name) return res.status(400).json({ gabim: 'Emri i markës është i detyrueshëm.' });

  const exists = db.prepare('SELECT id FROM brands WHERE name = ? COLLATE NOCASE').get(name);
  if (exists) return res.status(409).json({ gabim: 'Kjo markë ekziston.' });

  const photo = req.file ? `/uploads/${req.file.filename}` : null;
  const info = db.prepare('INSERT INTO brands (name, photo) VALUES (?, ?)').run(name, photo);
  res.status(201).json(db.prepare('SELECT * FROM brands WHERE id = ?').get(info.lastInsertRowid));
});

app.put('/api/brands/:id', auth, upload.single('photo'), (req, res) => {
  const db = getDb();
  const brand = db.prepare('SELECT * FROM brands WHERE id = ?').get(req.params.id);
  if (!brand) return res.status(404).json({ gabim: 'Marka nuk u gjet.' });

  const name = String(req.body.name || brand.name).trim();
  const clash = db
    .prepare('SELECT id FROM brands WHERE name = ? COLLATE NOCASE AND id <> ?')
    .get(name, brand.id);
  if (clash) return res.status(409).json({ gabim: 'Një markë tjetër ka këtë emër.' });

  let photo = brand.photo;
  if (req.file) {
    photo = `/uploads/${req.file.filename}`;
    if (brand.photo) {
      const old = path.join(__dirname, brand.photo.replace(/^\//, ''));
      fs.existsSync(old) && fs.unlinkSync(old);
    }
  }

  db.prepare('UPDATE brands SET name = ?, photo = ? WHERE id = ?').run(name, photo, brand.id);
  res.json(db.prepare('SELECT * FROM brands WHERE id = ?').get(brand.id));
});

app.delete('/api/brands/:id', auth, (req, res) => {
  const db = getDb();
  const linked = db
    .prepare('SELECT COUNT(*) AS c FROM products WHERE brand_id = ?')
    .get(req.params.id).c;
  if (linked > 0) {
    return res
      .status(409)
      .json({ gabim: `Marka ka ${linked} produkte të lidhura. Fshi ose ndrysho produktet më parë.` });
  }
  const brand = db.prepare('SELECT * FROM brands WHERE id = ?').get(req.params.id);
  if (!brand) return res.status(404).json({ gabim: 'Marka nuk u gjet.' });

  db.prepare('DELETE FROM brands WHERE id = ?').run(brand.id);
  if (brand.photo) {
    const file = path.join(__dirname, brand.photo.replace(/^\//, ''));
    fs.existsSync(file) && fs.unlinkSync(file);
  }
  res.json({ ok: true });
});

/* ------------------------------------------------------------------ */
/* Produkte                                                            */
/* ------------------------------------------------------------------ */
const productSelect = `
  SELECT p.*, b.name AS brand_name, b.photo AS brand_photo
  FROM products p JOIN brands b ON b.id = p.brand_id
`;

app.get('/api/products', auth, (req, res) => {
  const db = getDb();
  res.json(db.prepare(`${productSelect} ORDER BY p.name COLLATE NOCASE`).all());
});

app.post('/api/products', auth, (req, res) => {
  const db = getDb();
  const name = String(req.body.name || '').trim();
  const brandId = toInt(req.body.brand_id);
  const price = toInt(req.body.price);
  const cost = toInt(req.body.cost);

  if (!name || !brandId || price <= 0) {
    return res.status(400).json({ gabim: 'Emri, marka dhe çmimi në lekë janë të detyrueshëm.' });
  }
  if (!db.prepare('SELECT id FROM brands WHERE id = ?').get(brandId)) {
    return res.status(400).json({ gabim: 'Marka e zgjedhur nuk ekziston.' });
  }

  const info = db
    .prepare('INSERT INTO products (name, brand_id, price, cost) VALUES (?, ?, ?, ?)')
    .run(name, brandId, price, cost);
  res.status(201).json(db.prepare(`${productSelect} WHERE p.id = ?`).get(info.lastInsertRowid));
});

app.put('/api/products/:id', auth, (req, res) => {
  const db = getDb();
  const product = db.prepare('SELECT * FROM products WHERE id = ?').get(req.params.id);
  if (!product) return res.status(404).json({ gabim: 'Produkti nuk u gjet.' });

  const name = String(req.body.name ?? product.name).trim();
  const brandId = toInt(req.body.brand_id ?? product.brand_id);
  const price = toInt(req.body.price ?? product.price);
  const cost = toInt(req.body.cost ?? product.cost);

  if (!name || !brandId || price <= 0) {
    return res.status(400).json({ gabim: 'Emri, marka dhe çmimi në lekë janë të detyrueshëm.' });
  }

  db.prepare('UPDATE products SET name = ?, brand_id = ?, price = ?, cost = ? WHERE id = ?').run(
    name,
    brandId,
    price,
    cost,
    product.id
  );
  res.json(db.prepare(`${productSelect} WHERE p.id = ?`).get(product.id));
});

app.delete('/api/products/:id', auth, (req, res) => {
  const db = getDb();
  const product = db.prepare('SELECT id FROM products WHERE id = ?').get(req.params.id);
  if (!product) return res.status(404).json({ gabim: 'Produkti nuk u gjet.' });
  db.prepare('DELETE FROM products WHERE id = ?').run(product.id);
  res.json({ ok: true });
});

/* ------------------------------------------------------------------ */
/* Kliente                                                             */
/* ------------------------------------------------------------------ */
app.get('/api/clients', auth, (req, res) => {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT c.id, c.name,
              COUNT(b.id) AS bill_count,
              COALESCE(SUM(b.total), 0) AS spent,
              MAX(b.bill_date) AS last_bill
       FROM clients c LEFT JOIN bills b ON b.client_id = c.id
       GROUP BY c.id ORDER BY c.name COLLATE NOCASE`
    )
    .all();
  res.json(rows);
});

/** Sugjerime per autocomplete gjate krijimit te fatures. */
app.get('/api/clients/suggest', auth, (req, res) => {
  const db = getDb();
  const q = normalizeName(req.query.q || '');
  const rows = db
    .prepare('SELECT name FROM clients WHERE name_key LIKE ? ORDER BY name COLLATE NOCASE LIMIT 10')
    .all(`%${q}%`);
  res.json(rows.map((r) => r.name));
});

function upsertClient(rawName) {
  const db = getDb();
  const name = String(rawName).trim().replace(/\s+/g, ' ');
  const key = normalizeName(name);
  const existing = db.prepare('SELECT * FROM clients WHERE name_key = ?').get(key);
  if (existing) return existing;
  const info = db.prepare('INSERT INTO clients (name, name_key) VALUES (?, ?)').run(name, key);
  return db.prepare('SELECT * FROM clients WHERE id = ?').get(info.lastInsertRowid);
}

/* ------------------------------------------------------------------ */
/* Fatura                                                             */
/* ------------------------------------------------------------------ */
app.post('/api/bills', auth, (req, res) => {
  const db = getDb();
  const clientName = String(req.body.client_name || '').trim();
  const items = Array.isArray(req.body.items) ? req.body.items : [];

  if (!clientName) return res.status(400).json({ gabim: 'Emri i plot i klientit është i detyrueshëm.' });
  if (!items.length) return res.status(400).json({ gabim: 'Shto të paktën një produkt në faturë.' });

  const resolved = [];
  for (const item of items) {
    const product = db.prepare('SELECT * FROM products WHERE id = ?').get(toInt(item.product_id));
    const quantity = toInt(item.quantity);
    if (!product) return res.status(400).json({ gabim: 'Nj produkt i faturs nuk ekziston.' });
    if (quantity <= 0) return res.status(400).json({ gabim: 'Sasia duhet të jetë më e madhe se zero.' });
    resolved.push({
      product_id: product.id,
      name: product.name,
      price: product.price,
      cost: product.cost,
      quantity,
      total: product.price * quantity
    });
  }

  const total = resolved.reduce((sum, i) => sum + i.total, 0);
  const profit = resolved.reduce((sum, i) => sum + (i.price - i.cost) * i.quantity, 0);
  const billDate = (req.body.bill_date || new Date().toISOString()).slice(0, 10);

  const createBill = db.transaction(() => {
    const client = upsertClient(clientName);
    const info = db
      .prepare(
        'INSERT INTO bills (client_id, client_name, total, profit, bill_date) VALUES (?, ?, ?, ?, ?)'
      )
      .run(client.id, client.name, total, profit, billDate);
    const insertItem = db.prepare(
      'INSERT INTO bill_items (bill_id, product_id, name, price, cost, quantity, total) VALUES (?, ?, ?, ?, ?, ?, ?)'
    );
    resolved.forEach((i) =>
      insertItem.run(info.lastInsertRowid, i.product_id, i.name, i.price, i.cost, i.quantity, i.total)
    );
    return info.lastInsertRowid;
  });

  const billId = createBill();
  res.status(201).json(loadBill(billId));
});

function loadBill(id) {
  const db = getDb();
  const bill = db.prepare('SELECT * FROM bills WHERE id = ?').get(id);
  if (!bill) return null;
  bill.items = db.prepare('SELECT * FROM bill_items WHERE bill_id = ? ORDER BY id').all(id);
  return bill;
}

/** Filtrim: ?from=YYYY-MM-DD&to=YYYY-MM-DD&client_id=ose emri, pa filtra = gjithe kohes. */
function billFilters(query) {
  const where = [];
  const params = [];
  if (query.from) { where.push('bill_date >= ?'); params.push(query.from); }
  if (query.to) { where.push('bill_date <= ?'); params.push(query.to); }
  if (query.client_id && query.client_id !== 'all') { where.push('client_id = ?'); params.push(toInt(query.client_id)); }
  if (query.client && query.client !== 'all') { where.push('client_name = ? COLLATE NOCASE'); params.push(query.client); }
  return { clause: where.length ? `WHERE ${where.join(' AND ')}` : '', params };
}

app.get('/api/bills', auth, (req, res) => {
  const db = getDb();
  const { clause, params } = billFilters(req.query);
  const bills = db
    .prepare(`SELECT * FROM bills ${clause} ORDER BY bill_date DESC, id DESC`)
    .all(...params);
  const itemsStmt = db.prepare('SELECT * FROM bill_items WHERE bill_id = ? ORDER BY id');
  bills.forEach((b) => (b.items = itemsStmt.all(b.id)));
  res.json(bills);
});

app.get('/api/bills/:id', auth, (req, res) => {
  const bill = loadBill(toInt(req.params.id));
  if (!bill) return res.status(404).json({ gabim: 'Fatura nuk u gjet.' });
  res.json(bill);
});

/* ------------------------------------------------------------------ */
/* Raporte dhe fitim                                                   */
/* ------------------------------------------------------------------ */
app.get('/api/reports/summary', auth, (req, res) => {
  const db = getDb();
  const { clause, params } = billFilters(req.query);
  const row = db
    .prepare(
      `SELECT COUNT(*) AS numri_faturave,
              COALESCE(SUM(total), 0)  AS te_ardhura,
              COALESCE(SUM(profit), 0) AS fitimi
       FROM bills ${clause}`
    )
    .get(...params);

  const topProducts = db
    .prepare(
      `SELECT bi.name, SUM(bi.quantity) AS sasia, SUM(bi.total) AS shitje
       FROM bill_items bi JOIN bills b ON b.id = bi.bill_id
       ${clause ? clause.replace(/bill_date/g, 'b.bill_date').replace(/client_id/g, 'b.client_id').replace(/client_name/g, 'b.client_name') : ''}
       GROUP BY bi.name ORDER BY shitje DESC LIMIT 5`
    )
    .all(...params);

  res.json({ ...row, produktet_kryesore: topProducts });
});

/* ------------------------------------------------------------------ */
/* Gabime                                                              */
/* ------------------------------------------------------------------ */
app.use((err, req, res, next) => {
  console.error(err);
  res.status(err.status || 500).json({ gabim: err.message || 'Gabim i brendshëm i serverit.' });
});

/* ------------------------------------------------------------------ */
/* Start server after DB is ready                                      */
/* ------------------------------------------------------------------ */
initDb().then(() => {
  app.listen(PORT, () => {
    console.log(`Albanian Inter Oil sh.a - serveri punon në http://localhost:${PORT}`);
  });
}).catch((err) => {
  console.error('Failed to initialize database:', err);
  process.exit(1);
});