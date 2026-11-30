// ============ TELEGRAM APP STORE BOT + WEB ADMIN PANEL ============
// Node.js | telegraf | express | UPI QR | Render ready
const { Telegraf } = require('telegraf');
const QRCode = require('qrcode');
const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

// ---------------- HARDCODED CONFIG (yahin sab badlo) ----------------
const CONFIG = {
  BOT_TOKEN: process.env.BOT_TOKEN || 'PASTE_BOT_TOKEN_HERE',
  ADMIN_IDS: [123456789],                                   // apni Telegram numeric ID
  ADMIN_PASSWORD: process.env.ADMIN_PASSWORD || 'change-this-password', // web panel ka password
  PUBLIC_URL: process.env.RENDER_EXTERNAL_URL || '',        // Render khud deta hai
  DB_FILE: process.env.DB_FILE || './data.json',            // Render Disk ho to '/data/data.json'
  PORT: process.env.PORT || 3000,
  CURRENCY: '₹',
};

// Ye sab panel se bhi badal sakte ho (panel ki value DB me save hoti hai)
const DEFAULT_SETTINGS = {
  storeName: 'My App Store',
  support: '@your_username',
  upiId: 'yourname@upi',
  upiName: 'My App Store',
  welcome: '🏪 <b>Welcome to {store}</b>\n\n⚡ Instant access after payment approval\n🔒 Safe UPI payment\n\n👇 Choose a product:',
  // style: '' (default) | 'primary' (blue) | 'success' (green) | 'danger' (red)
  buttons: {
    product:  { text: '💎 {name} · {price}', style: 'primary' },
    buy:      { text: '💳 Buy Now · {price}', style: 'success' },
    paid:     { text: '✅ I have paid', style: 'success' },
    cancel:   { text: '❌ Cancel', style: 'danger' },
    back:     { text: '⬅️ Back', style: 'danger' },
    myorders: { text: '📦 My Orders', style: '' },
    support:  { text: '🆘 Support', style: '' },
  },
};

const DEFAULT_PRODUCTS = [
  { id: 1, name: 'Sample App Pro', price: 49, desc: 'Premium version, no ads.', type: 'link', url: 'https://example.com/sample.apk', active: true },
];

// ---------------- SIMPLE JSON DATABASE ----------------
let db = { users: {}, products: DEFAULT_PRODUCTS, orders: {}, counter: 1000, settings: {} };
if (fs.existsSync(CONFIG.DB_FILE)) {
  try { db = JSON.parse(fs.readFileSync(CONFIG.DB_FILE, 'utf8')); } catch (e) { console.log('DB read error', e.message); }
}
function mergeDefaults(d, defs) {
  for (const k in defs) {
    if (defs[k] && typeof defs[k] === 'object') d[k] = mergeDefaults(d[k] || {}, defs[k]);
    else if (d[k] === undefined) d[k] = defs[k];
  }
  return d;
}
db.settings = mergeDefaults(db.settings || {}, DEFAULT_SETTINGS);
let saveTimer = null;
const save = () => {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try { fs.mkdirSync(path.dirname(CONFIG.DB_FILE), { recursive: true }); fs.writeFileSync(CONFIG.DB_FILE, JSON.stringify(db)); }
    catch (e) { console.log('DB save error', e.message); }
  }, 300);
};
save();

// ---------------- HELPERS ----------------
const bot = new Telegraf(CONFIG.BOT_TOKEN);
const S = () => db.settings;
const isAdmin = (id) => CONFIG.ADMIN_IDS.includes(id);
const esc = (s = '') => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const money = (n) => `${CONFIG.CURRENCY}${n}`;
const fill = (t, v = {}) => String(t).replace(/\{(\w+)\}/g, (_, k) => (v[k] !== undefined ? v[k] : `{${k}}`));
const getProduct = (id) => db.products.find((p) => p.id === Number(id));
const waitingShot = new Map();
const newOrderId = () => `ORD${(++db.counter).toString(36).toUpperCase()}${Math.random().toString(36).slice(2, 5).toUpperCase()}`;

// button from settings (text + color editable from panel)
function btn(key, vars, data) {
  const b = S().buttons[key];
  const o = { text: fill(b.text, vars), callback_data: data };
  if (b.style) o.style = b.style;
  return o;
}
const cb = (text, data, style) => (style ? { text, callback_data: data, style } : { text, callback_data: data });
const kb = (rows) => ({ reply_markup: { inline_keyboard: rows } });
const HTML = { parse_mode: 'HTML' };

function registerUser(ctx) {
  const u = ctx.from;
  if (!db.users[u.id]) {
    db.users[u.id] = { id: u.id, name: u.first_name || '', username: u.username || '', joined: Date.now(), banned: false };
    save();
  }
  return db.users[u.id];
}
const homeRows = () => {
  const rows = db.products.filter((p) => p.active).map((p) => [btn('product', { name: p.name, price: money(p.price) }, `p:${p.id}`)]);
  rows.push([btn('myorders', {}, 'myorders'), btn('support', {}, 'support')]);
  return rows;
};
const homeText = () => fill(S().welcome, { store: esc(S().storeName) });

async function deliver(telegram, order) {
  const p = getProduct(order.productId);
  if (!p) return telegram.sendMessage(order.userId, 'Product not found, contact support.');
  const cap = `✅ <b>${esc(p.name)}</b>\nOrder: <code>${order.id}</code>\n\nThank you for your purchase!`;
  if (p.type === 'file') await telegram.sendDocument(order.userId, p.fileId, { caption: cap, ...HTML });
  else await telegram.sendMessage(order.userId, `${cap}\n\n🔗 Download: ${p.url}`, HTML);
}

async function approveOrder(id) {
  const o = db.orders[id];
  if (!o) throw new Error('Order not found');
  if (o.status === 'approved') return o;
  o.status = 'approved'; o.approvedAt = Date.now(); save();
  await deliver(bot.telegram, o);
  return o;
}
async function rejectOrder(id) {
  const o = db.orders[id];
  if (!o) throw new Error('Order not found');
  o.status = 'rejected'; save();
  await bot.telegram.sendMessage(o.userId, `❌ Order <code>${o.id}</code> reject hua. Galti lagi to ${esc(S().support)} se contact karo.`, HTML).catch(() => {});
  return o;
}

// ---------------- BOT: BAN CHECK ----------------
bot.use((ctx, next) => {
  if (ctx.from) {
    const u = registerUser(ctx);
    if (u.banned && !isAdmin(ctx.from.id)) return ctx.reply('🚫 You are banned.');
  }
  return next();
});

// ---------------- BOT: USER FLOW ----------------
bot.start((ctx) => ctx.reply(homeText(), { ...HTML, ...kb(homeRows()) }));
bot.action('home', async (ctx) => { await ctx.answerCbQuery(); await ctx.reply(homeText(), { ...HTML, ...kb(homeRows()) }); });
bot.action('support', (ctx) => ctx.answerCbQuery(`Support: ${S().support}`, { show_alert: true }));

bot.action(/^p:(\d+)$/, async (ctx) => {
  await ctx.answerCbQuery();
  const p = getProduct(ctx.match[1]);
  if (!p || !p.active) return ctx.reply('Product unavailable.');
  await ctx.reply(
    `💎 <b>${esc(p.name)}</b>\n\n${esc(p.desc)}\n\n💰 Price: <b>${money(p.price)}</b>\n⚡ Access right after payment is confirmed`,
    { ...HTML, ...kb([[btn('buy', { price: money(p.price), name: p.name }, `buy:${p.id}`)], [btn('back', {}, 'home')]]) }
  );
});

bot.action(/^buy:(\d+)$/, async (ctx) => {
  await ctx.answerCbQuery();
  const p = getProduct(ctx.match[1]);
  if (!p || !p.active) return ctx.reply('Product unavailable.');
  const id = newOrderId();
  db.orders[id] = { id, userId: ctx.from.id, productId: p.id, amount: p.price, status: 'created', created: Date.now() };
  save();
  const upi = `upi://pay?pa=${S().upiId}&pn=${encodeURIComponent(S().upiName)}&am=${p.price}&cu=INR&tn=${id}`;
  const png = await QRCode.toBuffer(upi, { width: 600, margin: 2 });
  await ctx.replyWithPhoto({ source: png }, {
    ...HTML,
    caption: `💳 <b>Scan & pay ${money(p.price)}</b>\n\n🛍 Plan: ${esc(p.name)}\n💰 Amount: <b>${money(p.price)}</b> (pay exactly this)\n🏦 UPI ID: <code>${esc(S().upiId)}</code>\n🧾 Order ID: <code>${id}</code>\n\n📸 After paying, tap the paid button and send the payment screenshot.`,
    ...kb([[btn('paid', {}, `paid:${id}`)], [btn('cancel', {}, `cancel:${id}`)]]),
  });
});

bot.action(/^cancel:(.+)$/, async (ctx) => {
  const o = db.orders[ctx.match[1]];
  if (o && o.userId === ctx.from.id && ['created', 'awaiting'].includes(o.status)) { o.status = 'cancelled'; save(); }
  waitingShot.delete(ctx.from.id);
  await ctx.answerCbQuery('Cancelled');
});

bot.action(/^paid:(.+)$/, async (ctx) => {
  const o = db.orders[ctx.match[1]];
  if (!o || o.userId !== ctx.from.id) return ctx.answerCbQuery('Order not found');
  if (o.status === 'approved') return ctx.answerCbQuery('Already approved');
  o.status = 'awaiting'; save();
  waitingShot.set(ctx.from.id, o.id);
  await ctx.answerCbQuery();
  await ctx.reply('📸 Ab payment ka <b>screenshot</b> yahin bhejo.', HTML);
});

bot.on('photo', async (ctx, next) => {
  const oid = waitingShot.get(ctx.from.id);
  const o = oid && db.orders[oid];
  if (!o) return next();
  o.status = 'review'; o.shot = ctx.message.photo.at(-1).file_id; save();
  waitingShot.delete(ctx.from.id);
  await ctx.reply('⏳ Screenshot mil gaya. Admin verify karke access dega (usually few minutes).');
  const p = getProduct(o.productId);
  for (const a of CONFIG.ADMIN_IDS) {
    ctx.telegram.sendPhoto(a, o.shot, {
      ...HTML,
      caption: `🧾 <b>New payment</b>\nOrder: <code>${o.id}</code>\nUser: ${esc(ctx.from.first_name)} (@${esc(ctx.from.username || '-')}) <code>${ctx.from.id}</code>\nProduct: ${esc(p?.name)}\nAmount: ${money(o.amount)}`,
      ...kb([[cb('✅ Approve', `ok:${o.id}`, 'success'), cb('❌ Reject', `no:${o.id}`, 'danger')]]),
    }).catch((e) => console.log('admin notify fail', a, e.message));
  }
});

bot.action('myorders', async (ctx) => {
  await ctx.answerCbQuery();
  const list = Object.values(db.orders).filter((o) => o.userId === ctx.from.id && o.status === 'approved');
  if (!list.length) return ctx.reply('Abhi koi purchase nahi hai.');
  await ctx.reply('📦 <b>Your purchases</b> (tap to re-download):', {
    ...HTML, ...kb(list.slice(-10).map((o) => [cb(`📥 ${getProduct(o.productId)?.name || 'Item'} · ${o.id}`, `get:${o.id}`)])),
  });
});
bot.action(/^get:(.+)$/, async (ctx) => {
  const o = db.orders[ctx.match[1]];
  await ctx.answerCbQuery();
  if (o && o.userId === ctx.from.id && o.status === 'approved') await deliver(ctx.telegram, o);
});

// ---------------- BOT: ADMIN (Telegram se approve/reject) ----------------
bot.action(/^ok:(.+)$/, async (ctx) => {
  if (!isAdmin(ctx.from.id)) return ctx.answerCbQuery('Not admin');
  try { await approveOrder(ctx.match[1]); await ctx.answerCbQuery('Approved ✅'); await ctx.editMessageCaption('✅ APPROVED').catch(() => {}); }
  catch (e) { await ctx.answerCbQuery(e.message, { show_alert: true }); }
});
bot.action(/^no:(.+)$/, async (ctx) => {
  if (!isAdmin(ctx.from.id)) return ctx.answerCbQuery('Not admin');
  try { await rejectOrder(ctx.match[1]); await ctx.answerCbQuery('Rejected'); await ctx.editMessageCaption('❌ REJECTED').catch(() => {}); }
  catch (e) { await ctx.answerCbQuery(e.message, { show_alert: true }); }
});
bot.command('admin', (ctx) => {
  if (!isAdmin(ctx.from.id)) return;
  const url = CONFIG.PUBLIC_URL ? `${CONFIG.PUBLIC_URL}/admin` : '(Render URL)/admin';
  ctx.reply(`🛠 Admin panel:\n${url}\n\nPassword config me hardcoded hai.`);
});
bot.catch((err) => console.log('Bot error:', err.message));

// ---------------- WEB ADMIN API ----------------
const app = express();
const makeToken = () => crypto.createHash('sha256').update(`${CONFIG.ADMIN_PASSWORD}:${CONFIG.BOT_TOKEN}`).digest('hex');
const fails = new Map();
const auth = (req, res, next) => {
  const t = req.get('x-token') || req.query.t;
  if (t && t === makeToken()) return next();
  res.status(401).json({ error: 'unauthorized' });
};

app.use(express.json({ limit: '1mb' }));
app.get('/', (_, res) => res.send('Bot running ✅'));
app.get('/admin', (_, res) => res.sendFile(path.join(__dirname, 'public', 'admin.html')));

app.post('/api/login', (req, res) => {
  const ip = req.ip;
  const f = fails.get(ip) || { n: 0, t: Date.now() };
  if (Date.now() - f.t > 15 * 60 * 1000) { f.n = 0; f.t = Date.now(); }
  if (f.n >= 8) return res.status(429).json({ error: 'Too many attempts, 15 min baad try karo' });
  if (req.body.password === CONFIG.ADMIN_PASSWORD) { fails.delete(ip); return res.json({ token: makeToken() }); }
  f.n++; fails.set(ip, f);
  res.status(401).json({ error: 'Wrong password' });
});

app.get('/api/state', auth, (req, res) => {
  const orders = Object.values(db.orders).sort((a, b) => b.created - a.created);
  const approved = orders.filter((o) => o.status === 'approved');
  res.json({
    stats: {
      users: Object.keys(db.users).length,
      approved: approved.length,
      review: orders.filter((o) => o.status === 'review').length,
      revenue: approved.reduce((s, o) => s + o.amount, 0),
      products: db.products.length,
    },
    products: db.products,
    orders: orders.slice(0, 300),
    users: Object.values(db.users).sort((a, b) => b.joined - a.joined).slice(0, 500),
    settings: db.settings,
    currency: CONFIG.CURRENCY,
  });
});

app.post('/api/product', auth, (req, res) => {
  const b = req.body;
  if (!b.name || !(Number(b.price) >= 0)) return res.status(400).json({ error: 'name & price required' });
  let p = b.id ? getProduct(b.id) : null;
  if (!p) { p = { id: Math.max(0, ...db.products.map((x) => x.id)) + 1 }; db.products.push(p); }
  Object.assign(p, {
    name: String(b.name), price: Number(b.price), desc: String(b.desc || ''),
    type: b.type === 'file' ? 'file' : 'link', url: b.url || '', fileId: b.fileId || p.fileId || '', active: b.active !== false,
  });
  if (p.type === 'link' && !p.url) return res.status(400).json({ error: 'link required' });
  if (p.type === 'file' && !p.fileId) return res.status(400).json({ error: 'file upload required' });
  save(); res.json(p);
});
app.delete('/api/product/:id', auth, (req, res) => {
  db.products = db.products.filter((p) => p.id !== Number(req.params.id)); save(); res.json({ ok: true });
});

// file upload (max ~50MB, Telegram bot limit)
app.post('/api/upload', auth, express.raw({ type: '*/*', limit: '50mb' }), async (req, res) => {
  try {
    const name = String(req.query.name || 'file.bin');
    const m = await bot.telegram.sendDocument(CONFIG.ADMIN_IDS[0], { source: req.body, filename: name }, { caption: `📤 Uploaded via panel: ${name}` });
    res.json({ fileId: m.document.file_id });
  } catch (e) { res.status(500).json({ error: e.message + ' (pehle bot ko /start karo admin account se)' }); }
});

app.post('/api/order/:id/approve', auth, async (req, res) => {
  try { await approveOrder(req.params.id); res.json({ ok: true }); } catch (e) { res.status(500).json({ error: e.message }); }
});
app.post('/api/order/:id/reject', auth, async (req, res) => {
  try { await rejectOrder(req.params.id); res.json({ ok: true }); } catch (e) { res.status(500).json({ error: e.message }); }
});
app.get('/api/shot/:id', auth, async (req, res) => {
  try {
    const o = db.orders[req.params.id];
    if (!o || !o.shot) return res.sendStatus(404);
    const link = await bot.telegram.getFileLink(o.shot);
    const r = await fetch(link.href);
    res.set('Content-Type', 'image/jpeg').send(Buffer.from(await r.arrayBuffer()));
  } catch (e) { res.sendStatus(500); }
});

app.post('/api/user/:id/ban', auth, (req, res) => {
  const u = db.users[req.params.id];
  if (!u) return res.status(404).json({ error: 'not found' });
  u.banned = !!req.body.banned; save(); res.json({ ok: true });
});
app.post('/api/give', auth, async (req, res) => {
  try {
    const p = getProduct(req.body.productId);
    if (!db.users[req.body.userId] || !p) return res.status(400).json({ error: 'invalid user/product' });
    const id = newOrderId();
    db.orders[id] = { id, userId: Number(req.body.userId), productId: p.id, amount: 0, status: 'approved', created: Date.now() };
    save(); await deliver(bot.telegram, db.orders[id]); res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.post('/api/broadcast', auth, async (req, res) => {
  const text = String(req.body.text || '').trim();
  if (!text) return res.status(400).json({ error: 'empty' });
  res.json({ ok: true, total: Object.keys(db.users).length });
  for (const u of Object.values(db.users)) {
    await bot.telegram.sendMessage(u.id, text).catch(() => {});
    await new Promise((r) => setTimeout(r, 50));
  }
});
app.post('/api/settings', auth, (req, res) => {
  const n = req.body || {};
  for (const k of ['storeName', 'support', 'upiId', 'upiName', 'welcome']) if (typeof n[k] === 'string' && n[k].trim()) db.settings[k] = n[k];
  if (n.buttons) {
    for (const k of Object.keys(db.settings.buttons)) {
      const b = n.buttons[k];
      if (!b) continue;
      if (typeof b.text === 'string' && b.text.trim()) db.settings.buttons[k].text = b.text;
      if (['', 'primary', 'success', 'danger'].includes(b.style)) db.settings.buttons[k].style = b.style;
    }
  }
  save(); res.json(db.settings);
});

app.listen(CONFIG.PORT, () => console.log('HTTP on', CONFIG.PORT));
bot.launch().then(() => console.log('Bot started'));
process.once('SIGINT', () => bot.stop('SIGINT'));
process.once('SIGTERM', () => bot.stop('SIGTERM'));
