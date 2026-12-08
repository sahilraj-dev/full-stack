const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer, WebSocket } = require('ws');

const PUBLIC_DIR = path.join(__dirname, 'public');
const MAX_EVENT_LOG = 500;
const PRESENCE_COLORS = [
  '#2563eb',
  '#7c3aed',
  '#059669',
  '#d97706',
  '#dc2626',
  '#0891b2',
  '#db2777',
];

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

function computeCounts(todos) {
  const completed = todos.filter((todo) => todo.completed).length;
  return {
    total: todos.length,
    completed,
    active: todos.length - completed,
  };
}

function createTodoServer() {
  const todos = [
    {
      id: 'seed-1',
      text: 'Review collaborative sync architecture',
      completed: true,
      updatedBy: 'System',
      updatedAt: new Date().toISOString(),
      seq: 1,
    },
    {
      id: 'seed-2',
      text: 'Test disconnect and missed-update resynchronisation',
      completed: false,
      updatedBy: 'System',
      updatedAt: new Date().toISOString(),
      seq: 2,
    },
  ];

  let seq = 2;
  const eventLog = [];
  const clients = new Map(); // ws -> { id, name, color, status, editingId, joinedAt }
  let userCounter = 0;

  function getOnlineUsers() {
    return Array.from(clients.values()).map((user) => ({
      id: user.id,
      name: user.name,
      color: user.color,
      status: user.status,
      editingId: user.editingId,
      joinedAt: user.joinedAt,
    }));
  }

  function sendJson(ws, payload) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }

  function broadcast(payload, excludeWs = null) {
    const serialized = JSON.stringify(payload);
    for (const clientWs of clients.keys()) {
      if (clientWs !== excludeWs && clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(serialized);
      }
    }
  }

  function broadcastPresence() {
    broadcast({
      type: 'presence',
      users: getOnlineUsers(),
      onlineCount: clients.size,
    });
  }

  function recordEvent(action, todo, actorName) {
    seq += 1;
    const event = {
      seq,
      action,
      todo: todo ? { ...todo } : null,
      actor: actorName,
      timestamp: new Date().toISOString(),
    };
    eventLog.push(event);
    if (eventLog.length > MAX_EVENT_LOG) {
      eventLog.shift();
    }
    return event;
  }

  function handleTodoMutation(user, message) {
    const now = new Date().toISOString();

    if (message.type === 'add_todo') {
      const text = String(message.text || '').trim();
      if (!text) return;

      const todo = {
        id: crypto.randomUUID(),
        text,
        completed: false,
        updatedBy: user.name,
        updatedAt: now,
        seq: seq + 1,
      };
      todos.push(todo);
      const event = recordEvent('added', todo, user.name);
      broadcast({
        type: 'todo_event',
        seq,
        event,
        todos,
        counts: computeCounts(todos),
      });
      return;
    }

    if (message.type === 'toggle_todo') {
      const todo = todos.find((item) => item.id === message.id);
      if (!todo) return;

      todo.completed = !todo.completed;
      todo.updatedBy = user.name;
      todo.updatedAt = now;
      todo.seq = seq + 1;
      const event = recordEvent(todo.completed ? 'completed' : 'reopened', todo, user.name);
      broadcast({
        type: 'todo_event',
        seq,
        event,
        todos,
        counts: computeCounts(todos),
      });
      return;
    }

    if (message.type === 'edit_todo') {
      const text = String(message.text || '').trim();
      const todo = todos.find((item) => item.id === message.id);
      if (!todo || !text) return;

      todo.text = text;
      todo.updatedBy = user.name;
      todo.updatedAt = now;
      todo.seq = seq + 1;
      const event = recordEvent('edited', todo, user.name);
      broadcast({
        type: 'todo_event',
        seq,
        event,
        todos,
        counts: computeCounts(todos),
      });
      return;
    }

    if (message.type === 'delete_todo') {
      const index = todos.findIndex((item) => item.id === message.id);
      if (index === -1) return;

      const [removed] = todos.splice(index, 1);
      const event = recordEvent('deleted', removed, user.name);
      broadcast({
        type: 'todo_event',
        seq,
        event,
        todos,
        counts: computeCounts(todos),
      });
    }
  }

  function handleSyncRequest(ws, user, message) {
    const requestedName = String(message.name || '').trim();
    if (requestedName) {
      user.name = requestedName.slice(0, 32);
    }

    const hasLastSeq = Number.isInteger(message.lastSeq) && message.lastSeq >= 0;
    if (!hasLastSeq) {
      sendJson(ws, {
        type: 'init',
        clientId: user.id,
        seq,
        todos,
        counts: computeCounts(todos),
        users: getOnlineUsers(),
      });
      broadcastPresence();
      return;
    }

    const lastSeq = Math.min(message.lastSeq, seq);
    const missedCount = Math.max(0, seq - lastSeq);
    const oldestLoggedSeq = eventLog.length > 0 ? eventLog[0].seq : seq + 1;
    const missedEvents =
      missedCount > 0 && lastSeq + 1 >= oldestLoggedSeq
        ? eventLog.filter((event) => event.seq > lastSeq)
        : [];

    sendJson(ws, {
      type: 'resync',
      clientId: user.id,
      previousSeq: lastSeq,
      seq,
      missedCount,
      missedEvents,
      todos,
      counts: computeCounts(todos),
      users: getOnlineUsers(),
    });
    broadcastPresence();
  }

  const httpServer = http.createServer((req, res) => {
    const urlPath = (req.url || '/').split('?')[0];

    if (urlPath === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, seq, online: clients.size }));
      return;
    }

    const relativePath = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
    const safePath = path.normalize(relativePath).replace(/^(\.\.(\/|\\|$))+/, '');
    const filePath = path.join(PUBLIC_DIR, safePath);

    if (!filePath.startsWith(PUBLIC_DIR)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }

    fs.readFile(filePath, (err, content) => {
      if (err) {
        res.writeHead(err.code === 'ENOENT' ? 404 : 500);
        res.end(err.code === 'ENOENT' ? 'Not found' : 'Server error');
        return;
      }

      const ext = path.extname(filePath);
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
      res.end(content);
    });
  });

  const wss = new WebSocketServer({ server: httpServer });

  wss.on('connection', (ws) => {
    userCounter += 1;
    const user = {
      id: crypto.randomUUID(),
      name: `User ${userCounter}`,
      color: PRESENCE_COLORS[(userCounter - 1) % PRESENCE_COLORS.length],
      status: 'online',
      editingId: null,
      joinedAt: new Date().toISOString(),
    };

    clients.set(ws, user);
    ws.isAlive = true;

    ws.on('pong', () => {
      ws.isAlive = true;
    });

    ws.on('message', (raw) => {
      let message;
      try {
        message = JSON.parse(raw.toString());
      } catch {
        sendJson(ws, { type: 'error', message: 'Invalid JSON payload' });
        return;
      }

      if (!message || typeof message.type !== 'string') return;

      switch (message.type) {
        case 'hello':
          handleSyncRequest(ws, user, message);
          break;
        case 'rename': {
          const nextName = String(message.name || '').trim();
          if (nextName) {
            user.name = nextName.slice(0, 32);
            broadcastPresence();
          }
          break;
        }
        case 'presence_state':
          user.status = message.status === 'idle' ? 'idle' : 'online';
          user.editingId = message.editingId || null;
          broadcastPresence();
          break;
        case 'add_todo':
        case 'toggle_todo':
        case 'edit_todo':
        case 'delete_todo':
          handleTodoMutation(user, message);
          break;
        default:
          break;
      }
    });

    ws.on('close', () => {
      clients.delete(ws);
      broadcastPresence();
    });
  });

  const heartbeatInterval = setInterval(() => {
    for (const ws of wss.clients) {
      if (ws.isAlive === false) {
        clients.delete(ws);
        ws.terminate();
        broadcastPresence();
        continue;
      }
      ws.isAlive = false;
      ws.ping();
    }
  }, 15000);

  wss.on('close', () => {
    clearInterval(heartbeatInterval);
  });

  function closeServer() {
    return new Promise((resolve) => {
      clearInterval(heartbeatInterval);
      for (const client of wss.clients) {
        client.terminate();
      }
      wss.close(() => {
        httpServer.close(() => resolve());
      });
    });
  }

  return {
    httpServer,
    wss,
    closeServer,
  };
}

if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  const { httpServer } = createTodoServer();
  httpServer.listen(PORT, () => {
    console.log(`Collaborative To-Do server running at http://localhost:${PORT}`);
  });
}

module.exports = { createTodoServer, computeCounts };
