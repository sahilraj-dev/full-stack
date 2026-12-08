(() => {
  const connectionBadge = document.getElementById('connection-badge');
  const seqBadge = document.getElementById('seq-badge');
  const toggleConnectionBtn = document.getElementById('toggle-connection-btn');
  const resyncBanner = document.getElementById('resync-banner');
  const resyncMessage = document.getElementById('resync-message');
  const dismissResyncBtn = document.getElementById('dismiss-resync-btn');

  const countTotal = document.getElementById('count-total');
  const countActive = document.getElementById('count-active');
  const countCompleted = document.getElementById('count-completed');
  const countMissed = document.getElementById('count-missed');

  const addTodoForm = document.getElementById('add-todo-form');
  const todoInput = document.getElementById('todo-input');
  const todoList = document.getElementById('todo-list');
  const emptyState = document.getElementById('empty-state');

  const nameForm = document.getElementById('name-form');
  const nameInput = document.getElementById('name-input');
  const onlineCount = document.getElementById('online-count');
  const presenceList = document.getElementById('presence-list');
  const activityLog = document.getElementById('activity-log');

  let ws = null;
  let clientId = null;
  let lastSeq = null;
  let reconnectTimer = null;
  let reconnectAttempts = 0;
  let manualDisconnect = false;
  let currentTodos = [];
  let currentUsers = [];
  let savedName = sessionStorage.getItem('collab_todo_name') || '';
  if (savedName) {
    nameInput.value = savedName;
  }

  function setConnectionState(state) {
    connectionBadge.classList.remove('badge-online', 'badge-connecting', 'badge-offline');
    if (state === 'online') {
      connectionBadge.textContent = 'Connected (Live)';
      connectionBadge.classList.add('badge-online');
      toggleConnectionBtn.textContent = 'Simulate Disconnect';
    } else if (state === 'connecting') {
      connectionBadge.textContent = 'Reconnecting...';
      connectionBadge.classList.add('badge-connecting');
      toggleConnectionBtn.textContent = 'Cancel Reconnect';
    } else {
      connectionBadge.textContent = 'Disconnected';
      connectionBadge.classList.add('badge-offline');
      toggleConnectionBtn.textContent = 'Reconnect & Resync';
    }
  }

  function updateSeq(seq) {
    lastSeq = seq;
    seqBadge.textContent = `Seq #${seq}`;
  }

  function renderCounts(counts) {
    countTotal.textContent = counts.total;
    countActive.textContent = counts.active;
    countCompleted.textContent = counts.completed;
  }

  function pushActivity(text) {
    const li = document.createElement('li');
    li.className = 'activity-item';
    li.textContent = text;
    activityLog.prepend(li);
    while (activityLog.children.length > 25) {
      activityLog.removeChild(activityLog.lastChild);
    }
  }

  function renderPresence(users) {
    currentUsers = users;
    onlineCount.textContent = `${users.length} online`;
    presenceList.innerHTML = '';

    for (const user of users) {
      const li = document.createElement('li');
      li.className = 'presence-item';

      const left = document.createElement('div');
      left.className = 'presence-user';

      const dot = document.createElement('span');
      dot.className = `presence-dot ${user.status === 'idle' ? 'idle' : ''}`;
      dot.style.backgroundColor = user.color;

      const label = document.createElement('span');
      label.textContent = user.id === clientId ? `${user.name} (you)` : user.name;

      left.append(dot, label);

      const tag = document.createElement('span');
      tag.className = 'presence-tag';
      tag.textContent = user.editingId ? 'editing...' : user.status;

      li.append(left, tag);
      presenceList.appendChild(li);
    }
  }

  function renderTodos(todos, highlightIds = new Set()) {
    currentTodos = todos;
    todoList.innerHTML = '';
    emptyState.classList.toggle('hidden', todos.length > 0);

    for (const todo of todos) {
      const li = document.createElement('li');
      li.className = `todo-item ${highlightIds.has(todo.id) ? 'just-synced' : ''}`;

      const main = document.createElement('div');
      main.className = 'todo-main';

      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = todo.completed;
      checkbox.setAttribute('aria-label', `Mark "${todo.text}" completed`);
      checkbox.addEventListener('change', () => {
        sendMessage({ type: 'toggle_todo', id: todo.id });
      });

      const textWrap = document.createElement('div');
      textWrap.className = 'todo-text-wrap';

      const span = document.createElement('span');
      span.className = `todo-text ${todo.completed ? 'completed' : ''}`;
      span.textContent = todo.text;

      const meta = document.createElement('span');
      meta.className = 'todo-meta';
      meta.textContent = `Updated by ${todo.updatedBy} • Seq #${todo.seq}`;

      textWrap.append(span, meta);
      main.append(checkbox, textWrap);

      const actions = document.createElement('div');
      actions.className = 'todo-actions';

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'btn btn-secondary btn-small';
      editBtn.textContent = 'Edit';
      editBtn.addEventListener('click', () => {
        sendMessage({ type: 'presence_state', status: 'online', editingId: todo.id });
        const nextText = window.prompt('Edit task:', todo.text);
        sendMessage({ type: 'presence_state', status: 'online', editingId: null });
        if (nextText !== null && nextText.trim()) {
          sendMessage({ type: 'edit_todo', id: todo.id, text: nextText.trim() });
        }
      });

      const deleteBtn = document.createElement('button');
      deleteBtn.type = 'button';
      deleteBtn.className = 'btn btn-danger';
      deleteBtn.textContent = 'Delete';
      deleteBtn.addEventListener('click', () => {
        sendMessage({ type: 'delete_todo', id: todo.id });
      });

      actions.append(editBtn, deleteBtn);
      li.append(main, actions);
      todoList.appendChild(li);
    }
  }

  function sendMessage(payload) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
      return true;
    }
    return false;
  }

  function connect() {
    clearTimeout(reconnectTimer);
    setConnectionState('connecting');

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    ws = new WebSocket(`${protocol}//${window.location.host}`);

    ws.addEventListener('open', () => {
      reconnectAttempts = 0;
      setConnectionState('online');
      sendMessage({
        type: 'hello',
        name: savedName || undefined,
        lastSeq: Number.isInteger(lastSeq) ? lastSeq : undefined,
      });
    });

    ws.addEventListener('message', (event) => {
      const data = JSON.parse(event.data);

      if (data.type === 'init') {
        clientId = data.clientId;
        updateSeq(data.seq);
        renderCounts(data.counts);
        renderTodos(data.todos);
        renderPresence(data.users);
        pushActivity(`Connected at Seq #${data.seq}`);
        return;
      }

      if (data.type === 'resync') {
        clientId = data.clientId;
        const missedIds = new Set(
          (data.missedEvents || []).map((evt) => evt.todo && evt.todo.id).filter(Boolean)
        );
        updateSeq(data.seq);
        renderCounts(data.counts);
        renderTodos(data.todos, missedIds);
        renderPresence(data.users);
        countMissed.textContent = data.missedCount;

        if (data.missedCount > 0) {
          resyncMessage.textContent = `Resynchronised after disconnect: caught up ${data.missedCount} missed update${
            data.missedCount === 1 ? '' : 's'
          } (Seq #${data.previousSeq} → #${data.seq}).`;
          resyncBanner.classList.remove('hidden');
          pushActivity(`Resynced ${data.missedCount} missed update(s)`);
        } else {
          resyncMessage.textContent = `Reconnected at Seq #${data.seq} — no updates missed.`;
          resyncBanner.classList.remove('hidden');
          pushActivity(`Reconnected at Seq #${data.seq} (0 missed)`);
        }
        return;
      }

      if (data.type === 'todo_event') {
        updateSeq(data.seq);
        renderCounts(data.counts);
        const highlightId = data.event?.todo?.id;
        renderTodos(data.todos, highlightId ? new Set([highlightId]) : new Set());
        if (data.event) {
          pushActivity(
            `#${data.seq}: ${data.event.actor} ${data.event.action} "${data.event.todo?.text || ''}"`
          );
        }
        return;
      }

      if (data.type === 'presence') {
        renderPresence(data.users);
      }
    });

    ws.addEventListener('close', () => {
      ws = null;
      setConnectionState('offline');
      if (!manualDisconnect) {
        reconnectAttempts += 1;
        const delayMs = Math.min(1000 * 2 ** (reconnectAttempts - 1), 8000);
        pushActivity(`Disconnected. Retrying in ${Math.round(delayMs / 1000)}s...`);
        reconnectTimer = setTimeout(connect, delayMs);
      } else {
        pushActivity('Disconnected manually (offline simulation)');
      }
    });
  }

  toggleConnectionBtn.addEventListener('click', () => {
    if (ws && ws.readyState === WebSocket.OPEN) {
      manualDisconnect = true;
      ws.close();
    } else {
      manualDisconnect = false;
      connect();
    }
  });

  dismissResyncBtn.addEventListener('click', () => {
    resyncBanner.classList.add('hidden');
  });

  addTodoForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const text = todoInput.value.trim();
    if (!text) return;
    if (sendMessage({ type: 'add_todo', text })) {
      todoInput.value = '';
    }
  });

  nameForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const nextName = nameInput.value.trim();
    if (!nextName) return;
    savedName = nextName;
    sessionStorage.setItem('collab_todo_name', savedName);
    sendMessage({ type: 'rename', name: savedName });
  });

  document.addEventListener('visibilitychange', () => {
    sendMessage({
      type: 'presence_state',
      status: document.hidden ? 'idle' : 'online',
      editingId: null,
    });
  });

  connect();
})();
