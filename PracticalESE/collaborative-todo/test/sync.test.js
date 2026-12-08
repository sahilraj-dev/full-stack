const test = require('node:test');
const assert = require('node:assert/strict');
const { WebSocket } = require('ws');
const { createTodoServer } = require('../server');

function connectClient(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const queue = [];
    const waiters = [];

    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      if (waiters.length > 0) {
        const waiter = waiters.shift();
        waiter(msg);
      } else {
        queue.push(msg);
      }
    });

    ws.on('open', () => {
      resolve({
        ws,
        nextMessage(predicate = null) {
          return new Promise((res, rej) => {
            const timeout = setTimeout(() => {
              rej(new Error('Timed out waiting for WebSocket message'));
            }, 3000);

            const check = () => {
              while (queue.length > 0) {
                const msg = queue.shift();
                if (!predicate || predicate(msg)) {
                  clearTimeout(timeout);
                  res(msg);
                  return true;
                }
              }
              return false;
            };

            if (check()) return;

            const waitLoop = (msg) => {
              if (!predicate || predicate(msg)) {
                clearTimeout(timeout);
                res(msg);
              } else {
                waiters.push(waitLoop);
              }
            };
            waiters.push(waitLoop);
          });
        },
        send(payload) {
          ws.send(JSON.stringify(payload));
        },
        close() {
          return new Promise((res) => {
            if (ws.readyState === WebSocket.CLOSED) return res();
            ws.once('close', res);
            ws.close();
          });
        },
      });
    });

    ws.on('error', reject);
  });
}

test('collaborative todo live updates, online presence, and missed-count resync after disconnect', async () => {
  const { httpServer, closeServer } = createTodoServer();

  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const { port } = httpServer.address();
  const wsUrl = `ws://127.0.0.1:${port}`;

  try {
    const clientA = await connectClient(wsUrl);
    clientA.send({ type: 'hello', name: 'Alice' });
    const initA = await clientA.nextMessage((m) => m.type === 'init');
    assert.equal(initA.seq, 2);
    assert.equal(initA.counts.total, 2);
    assert.equal(initA.users.length, 1);

    const clientB = await connectClient(wsUrl);
    clientB.send({ type: 'hello', name: 'Bob' });
    const initB = await clientB.nextMessage((m) => m.type === 'init');
    assert.equal(initB.users.length, 2);

    const presenceOnA = await clientA.nextMessage(
      (m) => m.type === 'presence' && m.onlineCount === 2
    );
    assert.equal(presenceOnA.users.map((u) => u.name).sort().join(','), 'Alice,Bob');

    // Live update from Alice reaches Bob immediately
    clientA.send({ type: 'add_todo', text: 'Live synced task' });
    const eventOnA = await clientA.nextMessage((m) => m.type === 'todo_event');
    const eventOnB = await clientB.nextMessage((m) => m.type === 'todo_event');
    assert.equal(eventOnA.seq, 3);
    assert.equal(eventOnB.seq, 3);
    assert.equal(eventOnB.counts.total, 3);

    const bobLastSeq = eventOnB.seq;

    // Bob disconnects; Alice sees presence drop to 1
    await clientB.close();
    const presenceAfterDrop = await clientA.nextMessage(
      (m) => m.type === 'presence' && m.onlineCount === 1
    );
    assert.equal(presenceAfterDrop.users[0].name, 'Alice');

    // While Bob is disconnected, Alice makes 3 updates
    clientA.send({ type: 'add_todo', text: 'Missed task 1' });
    const missed1 = await clientA.nextMessage((m) => m.type === 'todo_event');

    clientA.send({ type: 'add_todo', text: 'Missed task 2' });
    await clientA.nextMessage((m) => m.type === 'todo_event');

    clientA.send({ type: 'toggle_todo', id: missed1.event.todo.id });
    const missed3 = await clientA.nextMessage((m) => m.type === 'todo_event');
    assert.equal(missed3.seq, 6);

    // Bob reconnects sending lastSeq = 3 -> must resynchronise the 3 missed updates and counts
    const clientBReconnected = await connectClient(wsUrl);
    clientBReconnected.send({ type: 'hello', name: 'Bob', lastSeq: bobLastSeq });
    const resyncMsg = await clientBReconnected.nextMessage((m) => m.type === 'resync');

    assert.equal(resyncMsg.previousSeq, 3);
    assert.equal(resyncMsg.seq, 6);
    assert.equal(resyncMsg.missedCount, 3);
    assert.equal(resyncMsg.missedEvents.length, 3);
    assert.equal(resyncMsg.counts.total, 5);
    assert.equal(resyncMsg.counts.completed, 2);
    assert.equal(resyncMsg.counts.active, 3);

    await clientA.close();
    await clientBReconnected.close();
  } finally {
    await closeServer();
  }
});
