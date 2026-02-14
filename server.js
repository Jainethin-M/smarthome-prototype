import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import http from 'node:http';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 4040);
const isProd = process.env.NODE_ENV === 'production';

/**
 * In-memory "device registry" (prototype only).
 *
 * Each device has:
 * - type: string (bulb, fan, computer, ...)
 * - id: number
 * - name: string
 * - room: string
 * - status: boolean
 */
function seedDevices() {
  return [
    { type: 'bulb', id: 1, name: 'Living room bulb', room: 'Living Room', status: true },
    { type: 'bulb', id: 2, name: 'Bedroom bulb', room: 'Bedroom', status: false },
    { type: 'fan', id: 1, name: 'Living room fan', room: 'Living Room', status: true },
    { type: 'fan', id: 2, name: 'Bedroom fan', room: 'Bedroom', status: false },
    { type: 'computer', id: 1, name: 'Study PC', room: 'Study', status: true },
    { type: 'tv', id: 1, name: 'Living room TV', room: 'Living Room', status: false },
    { type: 'ac', id: 1, name: 'Bedroom AC', room: 'Bedroom', status: false },
    { type: 'fridge', id: 1, name: 'Kitchen fridge', room: 'Kitchen', status: true }
  ];
}

const devices = seedDevices();
const deviceIndex = new Map(devices.map((d) => [`${d.type}:${d.id}`, d]));

function listDevices() {
  // stable ordering for predictable UI
  return Array.from(deviceIndex.values()).sort((a, b) => {
    const t = a.type.localeCompare(b.type);
    if (t !== 0) return t;
    return a.id - b.id;
  });
}

function parseBooleanQuery(val) {
  if (val === undefined) return { ok: true, value: undefined };
  const s = String(val).trim().toLowerCase();
  if (['true', '1', 'on', 'yes'].includes(s)) return { ok: true, value: true };
  if (['false', '0', 'off', 'no'].includes(s)) return { ok: true, value: false };
  return { ok: false, value: undefined };
}

// --- SSE (Server-Sent Events) to keep UI synced with external API calls ---
const sseClients = new Set();

function sseSend(res, payload) {
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

function broadcastState() {
  const payload = { ts: Date.now(), devices: listDevices() };
  for (const res of sseClients) {
    try {
      sseSend(res, payload);
    } catch {
      // ignore broken connections; they'll be cleaned up on 'close'
    }
  }
}

async function createApp() {
  const app = express();

  // Helpful for testing with Bruno / Postman from other origins (prototype convenience).
  app.use((req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    next();
  });

  // ---- API ----
  app.get('/health', (req, res) => {
    res.json({ ok: true, ts: Date.now() });
  });

  app.get('/api/devices', (req, res) => {
    res.json({ ok: true, ts: Date.now(), devices: listDevices() });
  });

  // SSE stream. Frontend subscribes to this to stay in sync even if API is called externally.
  app.get('/events', (req, res) => {
    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');

    // Initial snapshot
    sseSend(res, { ts: Date.now(), devices: listDevices() });

    sseClients.add(res);

    // Keep-alive ping (as a comment) so proxies don't close the connection.
    const ping = setInterval(() => {
      try {
        res.write(`: ping ${Date.now()}\n\n`);
      } catch {
        // no-op
      }
    }, 15000);

    req.on('close', () => {
      clearInterval(ping);
      sseClients.delete(res);
    });
  });

  function handleDeviceUpdate(req, res) {
    const { type, id } = req.params;
    const idNum = Number(id);

    if (!Number.isFinite(idNum)) {
      res.status(400).json({ ok: false, error: 'Invalid id. id must be a number.' });
      return;
    }

    const key = `${String(type).toLowerCase()}:${idNum}`;
    const device = deviceIndex.get(key);
    if (!device) {
      res.status(404).json({ ok: false, error: `No device found for ${type}/${idNum}` });
      return;
    }

    const parsed = parseBooleanQuery(req.query.status);
    if (!parsed.ok) {
      res.status(400).json({
        ok: false,
        error: 'Invalid status query. Use status=true|false (also supports 1/0, on/off).'
      });
      return;
    }

    const desired = parsed.value === undefined ? !device.status : parsed.value;
    const changed = device.status !== desired;

    device.status = desired;

    if (changed) broadcastState();

    res.json({ ok: true, changed, device, ts: Date.now() });
  }

  // For your Bruno example:
  //   http://localhost:4040/bulb/1?status=false
  // Note: the :id part is restricted to digits so we don't collide with Vite routes like /@vite/client.
  app.get('/:type/:id(\\d+)', handleDeviceUpdate);

  // Optional alias (sometimes nicer for automation):
  //   http://localhost:4040/api/device/bulb/1?status=false
  app.get('/api/device/:type/:id(\\d+)', handleDeviceUpdate);

  // ---- Frontend (Vite) ----
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');

    const vite = await createViteServer({
      root: __dirname,
      server: { middlewareMode: true },
      appType: 'custom'
    });

    // use Vite's connect instance as middleware
    app.use(vite.middlewares);

    // SPA fallback - always serve index.html
    app.use('*', async (req, res, next) => {
      try {
        const url = req.originalUrl;
        const htmlPath = path.resolve(__dirname, 'index.html');
        let template = await fs.readFile(htmlPath, 'utf-8');
        template = await vite.transformIndexHtml(url, template);
        res.status(200).set({ 'Content-Type': 'text/html' }).end(template);
      } catch (e) {
        vite.ssrFixStacktrace(e);
        next(e);
      }
    });
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath, { index: false }));

    app.use('*', async (req, res) => {
      const html = await fs.readFile(path.join(distPath, 'index.html'), 'utf-8');
      res.status(200).set({ 'Content-Type': 'text/html' }).end(html);
    });
  }

  return app;
}

const app = await createApp();
const server = http.createServer(app);

server.listen(PORT, () => {
  // eslint-disable-next-line no-console
  console.log(`Home IoT prototype running at http://localhost:${PORT}`);
  console.log(`Mode: ${isProd ? 'production' : 'development'}`);
  console.log(`Try:  curl "http://localhost:${PORT}/bulb/1?status=false"`);
});
