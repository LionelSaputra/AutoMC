/**
 * MC Bot Web Dashboard - Express API Server
 * Provides REST API + SSE log streaming for the web dashboard.
 * Modified to support multi-bot operations.
 */

const express = require('express');
const fs = require('fs');
const path = require('path');

const CONFIG_PATH = path.join(__dirname, '..', 'config.json');
const PUBLIC_DIR = path.join(__dirname, 'public');

// Circular log buffer (last 500 lines)
const LOG_BUFFER_MAX = 500;
const logBuffer = [];

// SSE clients
let sseClients = [];

// Bot controller reference (set from index.js via init())
let _botController = null;

/**
 * Append a log entry to the buffer and push to all SSE clients.
 */
function appendLog(text, botName = null) {
  const entry = { ts: Date.now(), text, botName };
  logBuffer.push(entry);
  if (logBuffer.length > LOG_BUFFER_MAX) logBuffer.shift();
  for (const client of sseClients) {
    try { client.res.write(`data: ${JSON.stringify(entry)}\n\n`); } catch (_) {}
  }
}

/**
 * Call this from index.js to wire up the bot controller.
 * @param {object} controller - { start, stop, restart, getStatus }
 */
function init(controller) {
  _botController = controller;
}

// ─── Express App ─────────────────────────────────────────────────────────────

const app = express();
app.use(express.json());
app.use(express.static(PUBLIC_DIR, {
  setHeaders: (res, filePath) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  }
}));

// ── API: Status ───────────────────────────────────────────────────────────────
app.get('/api/status', (req, res) => {
  const status = _botController ? _botController.getStatus() : { bots: [] };
  res.json(status);
});

// ── API: Bot Control ──────────────────────────────────────────────────────────
app.post('/api/start', async (req, res) => {
  if (!_botController) return res.status(503).json({ error: 'MCMiner controller not initialized' });
  const username = req.body.username || req.query.username;
  try {
    await _botController.start(username);
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.post('/api/stop', async (req, res) => {
  if (!_botController) return res.status(503).json({ error: 'MCMiner controller not initialized' });
  const username = req.body.username || req.query.username;
  try {
    await _botController.stop(username);
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.post('/api/restart', async (req, res) => {
  if (!_botController) return res.status(503).json({ error: 'MCMiner controller not initialized' });
  const username = req.body.username || req.query.username;
  try {
    await _botController.restart(username);
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.post('/api/inventory/drop', async (req, res) => {
  if (!_botController) return res.status(503).json({ error: 'MCMiner controller not initialized' });
  const { username, slot } = req.body;
  if (slot === undefined || isNaN(slot)) {
    return res.status(400).json({ error: 'Invalid or missing slot index' });
  }
  if (!username) {
    return res.status(400).json({ error: 'Missing username parameter' });
  }
  try {
    if (typeof _botController.dropItem === 'function') {
      await _botController.dropItem(username, parseInt(slot, 10));
      res.json({ ok: true });
    } else {
      res.status(501).json({ error: 'Drop command not supported by MCMiner' });
    }
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get('/api/detect-coordinates', async (req, res) => {
  if (!_botController) return res.status(503).json({ error: 'MCMiner controller not initialized' });
  const username = req.query.username || req.body.username;
  if (!username) {
    return res.status(400).json({ error: 'Missing username parameter' });
  }
  try {
    if (typeof _botController.detectCoordinates === 'function') {
      const coords = await _botController.detectCoordinates(username);
      res.json(coords);
    } else {
      res.status(501).json({ error: 'Coordinate detection not supported by MCMiner' });
    }
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.post('/api/chat', async (req, res) => {
  if (!_botController) return res.status(503).json({ error: 'MCMiner controller not initialized' });
  const { username, message } = req.body;
  if (!message) return res.status(400).json({ error: 'Missing message content' });
  if (!username) return res.status(400).json({ error: 'Missing username' });
  try {
    if (typeof _botController.sendChat === 'function') {
      await _botController.sendChat(username, message);
      res.json({ ok: true });
    } else {
      res.status(501).json({ error: 'Chat sending not supported' });
    }
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.post('/api/action/warp', async (req, res) => {
  if (!_botController) return res.status(503).json({ error: 'MCMiner controller not initialized' });
  const username = req.body.username || req.query.username;
  if (!username) return res.status(400).json({ error: 'Missing username parameter' });
  try {
    if (typeof _botController.warpToIsland === 'function') {
      await _botController.warpToIsland(username);
      res.json({ ok: true });
    } else {
      res.status(501).json({ error: 'Warp not supported' });
    }
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ── API: Floor Placer Control ──────────────────────────────────────────────────
app.post('/api/floor/start', async (req, res) => {
  if (!_botController) return res.status(503).json({ error: 'MCMiner controller not initialized' });
  const username = req.body.username || req.query.username;
  if (!username) return res.status(400).json({ error: 'Missing username parameter' });
  try {
    if (typeof _botController.startFloorPlacer === 'function') {
      await _botController.startFloorPlacer(username);
      res.json({ ok: true });
    } else {
      res.status(501).json({ error: 'Floor Placer not supported' });
    }
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.post('/api/floor/stop', async (req, res) => {
  if (!_botController) return res.status(503).json({ error: 'MCMiner controller not initialized' });
  const username = req.body.username || req.query.username;
  if (!username) return res.status(400).json({ error: 'Missing username parameter' });
  try {
    if (typeof _botController.stopFloorPlacer === 'function') {
      await _botController.stopFloorPlacer(username);
      res.json({ ok: true });
    } else {
      res.status(501).json({ error: 'Floor Placer not supported' });
    }
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.post('/api/floor/configure', async (req, res) => {
  if (!_botController) return res.status(503).json({ error: 'MCMiner controller not initialized' });
  const { username, settings } = req.body;
  if (!username) return res.status(400).json({ error: 'Missing username parameter' });
  if (!settings) return res.status(400).json({ error: 'Missing settings parameter' });
  try {
    if (typeof _botController.configureFloorPlacer === 'function') {
      await _botController.configureFloorPlacer(username, settings);
      res.json({ ok: true });
    } else {
      res.status(501).json({ error: 'Floor Placer configuration not supported' });
    }
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ── API: Config ───────────────────────────────────────────────────────────────
app.get('/api/config', (req, res) => {
  try {
    if (_botController && typeof _botController.getConfig === 'function') {
      res.json(_botController.getConfig());
    } else {
      const cfg = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
      res.json(cfg);
    }
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.post('/api/config', (req, res) => {
  try {
    const body = req.body;
    if (!body || typeof body !== 'object') return res.status(400).json({ error: 'Invalid body' });
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(body, null, 2), 'utf8');
    
    // Dynamically update the in-memory config object inside index.js
    if (_botController && typeof _botController.updateConfig === 'function') {
      _botController.updateConfig(body);
    }
    
    let logMsg = `[Web] Config saved and dynamically loaded in memory.`;
    if (process.env.BOT_CONFIG_JSON) {
      logMsg += ` NOTE: BOT_CONFIG_JSON environment variable is active! On next Railway restart, settings will revert unless you update the BOT_CONFIG_JSON variable in your Railway dashboard with this new JSON configuration.`;
    }
    appendLog(logMsg);
    
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ── API: Live Logs (SSE) ──────────────────────────────────────────────────────
app.get('/api/logs', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  // Send buffered logs immediately
  for (const entry of logBuffer) {
    res.write(`data: ${JSON.stringify(entry)}\n\n`);
  }

  const client = { id: Date.now(), res };
  sseClients.push(client);

  req.on('close', () => {
    sseClients = sseClients.filter(c => c.id !== client.id);
  });
});

// ── API: Log history ──────────────────────────────────────────────────────────
app.get('/api/logs/history', (req, res) => {
  res.json(logBuffer);
});

// ── Fallback: serve SPA ───────────────────────────────────────────────────────
app.get(/.*/, (req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

// ─── Start Server ─────────────────────────────────────────────────────────────
function start(port = process.env.PORT || 3000) {
  app.listen(port, '0.0.0.0', () => {
    console.log(`[Web] Dashboard running on port ${port}`);
  });
}

module.exports = { init, appendLog, start };
