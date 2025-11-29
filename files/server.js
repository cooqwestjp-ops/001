// server.js
// Express + ws WebSocket server with SQLite persistence.
// WebSocket authentication: browser sends token as subprotocol (new WebSocket(url, token))
// Admin REST endpoints require X-Admin-Token header.

const express = require('express');
const path = require('path');
const bodyParser = require('body-parser');
const sqlite3 = require('sqlite3').verbose();
const { open } = require('sqlite');
const http = require('http');
const WebSocket = require('ws');
const { randomBytes } = require('crypto');

const PORT = process.env.PORT || 3000;
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || 'changeme';
const DB_FILE = process.env.DB_FILE || path.join(__dirname, 'data', 'orders.db');

async function initDb() {
  const db = await open({ filename: DB_FILE, driver: sqlite3.Database });
  await db.run(`CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY,
    created_at TEXT,
    received_at TEXT,
    customer TEXT,
    items TEXT,
    total INTEGER,
    status TEXT,
    completed_at TEXT,
    complete_note TEXT,
    raw_order TEXT
  )`);
  return db;
}

function generateId(){ return Date.now().toString(36) + '-' + randomBytes(3).toString('hex'); }

(async () => {
  const db = await initDb();

  const app = express();
  app.use(bodyParser.json());
  app.use(express.static(path.join(__dirname, '.')));

  // HTTP server for both express and ws
  const server = http.createServer(app);
  const wss = new WebSocket.Server({ noServer: true });

  // Manage connected ws clients (Set of ws)
  const wsClients = new Set();

  // WebSocket upgrade handling: validate subprotocol (token)
  server.on('upgrade', (request, socket, head) => {
    // Sec-WebSocket-Protocol is available in request.headers['sec-websocket-protocol']
    const protocols = (request.headers['sec-websocket-protocol'] || '').split(',').map(s => s.trim()).filter(Boolean);
    const token = protocols[0] || '';
    if (!token || token !== ADMIN_TOKEN) {
      // Reject
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(request, socket, head, (ws) => {
      ws.protocol = token; // store for reference
      wss.emit('connection', ws, request);
    });
  });

  wss.on('connection', async (ws, req) => {
    wsClients.add(ws);
    console.log('WS client connected. total:', wsClients.size);
    // send current orders snapshot
    try {
      const rows = await db.all('SELECT * FROM orders ORDER BY received_at ASC');
      const orders = rows.map(r => ({
        id: r.id,
        created_at: r.created_at,
        received_at: r.received_at,
        customer: JSON.parse(r.customer || '{}'),
        items: JSON.parse(r.items || '[]'),
        total: r.total,
        status: r.status,
        completed_at: r.completed_at,
        complete_note: r.complete_note
      }));
      ws.send(JSON.stringify({ type: 'orders_snapshot', orders }));
    } catch (err) { console.error('snapshot error', err); }

    ws.on('close', () => { wsClients.delete(ws); console.log('WS client disconnected. total:', wsClients.size); });
    ws.on('error', (err) => { console.error('ws error', err); ws.close(); });
  });

  function broadcast(msg) {
    const data = JSON.stringify(msg);
    for (const client of wsClients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(data);
      }
    }
  }

  // Helper: require admin token from header
  function requireAdmin(req, res) {
    const token = req.header('X-Admin-Token') || '';
    if (!token || token !== ADMIN_TOKEN) { res.status(401).send('Unauthorized'); return false; }
    return true;
  }

  // POST /order - accept orders from frontend
  app.post('/order', async (req, res) => {
    try {
      const order = req.body || {};
      if (!order.items || !Array.isArray(order.items) || order.items.length === 0) {
        return res.status(400).send('items が必要です');
      }
      const id = generateId();
      const now = new Date().toISOString();
      const dbOrder = {
        id,
        created_at: order.created_at || now,
        received_at: now,
        customer: JSON.stringify(order.customer || {}),
        items: JSON.stringify(order.items || []),
        total: order.total || order.items.reduce((s,i)=>s+Number(i.price||0),0),
        status: 'new',
        raw_order: JSON.stringify(order)
      };
      await db.run(
        `INSERT INTO orders (id, created_at, received_at, customer, items, total, status, raw_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        dbOrder.id, dbOrder.created_at, dbOrder.received_at, dbOrder.customer, dbOrder.items, dbOrder.total, dbOrder.status, dbOrder.raw_order
      );
      const created = {
        id: dbOrder.id,
        created_at: dbOrder.created_at,
        received_at: dbOrder.received_at,
        customer: JSON.parse(dbOrder.customer),
        items: JSON.parse(dbOrder.items),
        total: dbOrder.total,
        status: dbOrder.status
      };
      // notify WS clients
      broadcast({ type: 'order_created', order: created });
      console.log('Order received', created.id);
      return res.status(201).json({ status: 'ok', id: dbOrder.id });
    } catch (err) {
      console.error(err);
      return res.status(500).send('server error');
    }
  });

  // GET /orders - admin
  app.get('/orders', async (req, res) => {
    if (!requireAdmin(req, res)) return;
    const rows = await db.all('SELECT * FROM orders ORDER BY received_at ASC');
    const orders = rows.map(r => ({
      id: r.id,
      created_at: r.created_at,
      received_at: r.received_at,
      customer: JSON.parse(r.customer || '{}'),
      items: JSON.parse(r.items || '[]'),
      total: r.total,
      status: r.status,
      completed_at: r.completed_at,
      complete_note: r.complete_note
    }));
    return res.json(orders);
  });

  // POST /order/:id/complete - admin marks complete
  app.post('/order/:id/complete', async (req, res) => {
    if (!requireAdmin(req, res)) return;
    const id = req.params.id;
    const row = await db.get('SELECT * FROM orders WHERE id = ?', id);
    if (!row) return res.status(404).send('order not found');
    if (row.status === 'completed') return res.status(400).send('already completed');
    const now = new Date().toISOString();
    const note = req.body?.note || '';
    await db.run('UPDATE orders SET status = ?, completed_at = ?, complete_note = ? WHERE id = ?', 'completed', now, note, id);
    const updated = await db.get('SELECT * FROM orders WHERE id = ?', id);
    const orderObj = {
      id: updated.id,
      created_at: updated.created_at,
      received_at: updated.received_at,
      customer: JSON.parse(updated.customer || '{}'),
      items: JSON.parse(updated.items || '[]'),
      total: updated.total,
      status: updated.status,
      completed_at: updated.completed_at,
      complete_note: updated.complete_note
    };
    broadcast({ type: 'order_updated', order: orderObj });
    return res.json(orderObj);
  });

  // start
  server.listen(PORT, () => {
    console.log(`Server listening on http://localhost:${PORT}`);
    console.log('ADMIN_TOKEN set:', Boolean(ADMIN_TOKEN));
    console.log('DB_FILE:', DB_FILE);
  });
})();