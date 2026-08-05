const app = document.getElementById('app');
const socket = io();

let state = {
  user: null,
  rooms: [],
  activeRoomId: null,
  tasks: [],
  messages: []
};

function render() {
  if (!state.user) {
    app.innerHTML = `
      <div class="auth-card">
        <h1>TeamBoard</h1>
        <p>Онлайн-платформа для задач и чата</p>
        <form id="authForm">
          <input id="username" placeholder="Имя пользователя" required />
          <input id="password" type="password" placeholder="Пароль" required />
          <button type="submit">Войти / Зарегистрироваться</button>
        </form>
        <p class="small">Если аккаунта нет — он будет создан автоматически.</p>
      </div>
    `;

    const form = document.getElementById('authForm');
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const username = document.getElementById('username').value.trim();
      const password = document.getElementById('password').value;

      try {
        const loginResponse = await fetch('/api/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username, password })
        });

        if (loginResponse.ok) {
          const user = await loginResponse.json();
          localStorage.setItem('teamboard-user', JSON.stringify(user));
          state.user = user;
          render();
          await loadRooms();
          return;
        }

        const loginData = await loginResponse.json();
        const registerResponse = await fetch('/api/register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username, password })
        });

        const registerData = await registerResponse.json();
        if (!registerResponse.ok) {
          throw new Error(registerData.error || 'Ошибка регистрации');
        }

        localStorage.setItem('teamboard-user', JSON.stringify(registerData));
        state.user = registerData;
        render();
        await loadRooms();
      } catch (error) {
        alert(error.message);
      }
    });

    return;
  }

  app.innerHTML = `
    <div class="app-shell">
      <div class="header">
        <div>
          <h2>TeamBoard</h2>
          <p class="small">Пользователь: ${state.user.username}</p>
        </div>
        <button id="logoutBtn">Выйти</button>
      </div>

      <div class="room-card" style="padding: 16px; margin-bottom: 16px;">
        <h3>Комнаты</h3>
        <div class="room-list" id="roomList"></div>
        <form id="roomForm" style="display:flex; gap:10px; margin-top: 10px;">
          <input id="roomName" placeholder="Название новой комнаты" required />
          <button type="submit">Создать</button>
        </form>
      </div>

      <div class="grid">
        <div class="workspace-card">
          <h3>Канбан-доска</h3>
          <form id="taskForm" class="task-form">
            <input id="taskTitle" placeholder="Название задачи" required />
            <select id="taskStatus">
              <option value="todo">К выполнению</option>
              <option value="doing">В работе</option>
              <option value="done">Готово</option>
            </select>
            <button type="submit">Добавить задачу</button>
          </form>
          <div class="board" id="board"></div>
        </div>

        <div class="chat-card workspace-card">
          <h3>Чат комнаты</h3>
          <div class="messages" id="messages"></div>
          <form id="messageForm" class="message-form">
            <input id="messageText" placeholder="Введите сообщение" required />
            <button type="submit">Отправить</button>
          </form>
        </div>
      </div>
    </div>
  `;

  document.getElementById('logoutBtn').addEventListener('click', () => {
    localStorage.removeItem('teamboard-user');
    state.user = null;
    state.rooms = [];
    state.tasks = [];
    state.messages = [];
    render();
  });

  document.getElementById('roomForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const name = document.getElementById('roomName').value.trim();
    if (!name) return;

    try {
      const response = await fetch('/api/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, userId: state.user.id })
      });

      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Ошибка');
      document.getElementById('roomName').value = '';
      await loadRooms();
      selectRoom(data.id);
    } catch (error) {
      alert(error.message);
    }
  });

  document.getElementById('taskForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const title = document.getElementById('taskTitle').value.trim();
    const status = document.getElementById('taskStatus').value;
    if (!state.activeRoomId || !title) return;

    try {
      const response = await fetch(`/api/rooms/${state.activeRoomId}/tasks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, status, userId: state.user.id })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Ошибка');
      document.getElementById('taskTitle').value = '';
      await loadRoomData(state.activeRoomId);
    } catch (error) {
      alert(error.message);
    }
  });

  document.getElementById('messageForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const text = document.getElementById('messageText').value.trim();
    if (!state.activeRoomId || !text) return;

    try {
      const response = await fetch(`/api/rooms/${state.activeRoomId}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, userId: state.user.id, username: state.user.username })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Ошибка');
      document.getElementById('messageText').value = '';
      await loadRoomData(state.activeRoomId);
    } catch (error) {
      alert(error.message);
    }
  });

  renderRooms();
  renderBoard();
  renderMessages();
  if (state.activeRoomId) {
    loadRoomData(state.activeRoomId);
  } else {
    loadRooms();
  }
}

function renderRooms() {
  const roomList = document.getElementById('roomList');
  if (!roomList) return;
  roomList.innerHTML = state.rooms.map((room) => `
    <button class="room-pill ${room.id === state.activeRoomId ? 'active' : ''}" data-room-id="${room.id}">
      ${room.name}
    </button>
  `).join('');

  roomList.querySelectorAll('.room-pill').forEach((btn) => {
    btn.addEventListener('click', () => selectRoom(Number(btn.dataset.roomId)));
  });
}

function renderBoard() {
  const board = document.getElementById('board');
  if (!board) return;

  const columns = {
    todo: 'К выполнению',
    doing: 'В работе',
    done: 'Готово'
  };

  board.innerHTML = Object.entries(columns).map(([status, title]) => `
    <div class="column">
      <h3>${title}</h3>
      ${state.tasks.filter((task) => task.status === status).map((task) => `
        <div class="task-card">
          <strong>${task.title}</strong>
          <select data-task-id="${task.id}" data-current-status="${task.status}">
            <option value="todo" ${task.status === 'todo' ? 'selected' : ''}>К выполнению</option>
            <option value="doing" ${task.status === 'doing' ? 'selected' : ''}>В работе</option>
            <option value="done" ${task.status === 'done' ? 'selected' : ''}>Готово</option>
          </select>
        </div>
      `).join('')}
    </div>
  `).join('');

  board.querySelectorAll('select[data-task-id]').forEach((select) => {
    select.addEventListener('change', async (event) => {
      const taskId = event.target.dataset.taskId;
      const status = event.target.value;
      try {
        const response = await fetch(`/api/tasks/${taskId}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status })
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Ошибка');
        await loadRoomData(state.activeRoomId);
      } catch (error) {
        alert(error.message);
      }
    });
  });
}

function renderMessages() {
  const messages = document.getElementById('messages');
  if (!messages) return;
  messages.innerHTML = state.messages.map((message) => `
    <div class="message">
      <strong>${message.username}</strong>
      <div>${message.text}</div>
      <div class="small">${new Date(message.created_at).toLocaleTimeString('ru-RU')}</div>
    </div>
  `).join('');
  messages.scrollTop = messages.scrollHeight;
}

async function loadRooms() {
  const response = await fetch('/api/rooms');
  const rooms = await response.json();
  state.rooms = rooms;
  if (!state.activeRoomId && rooms.length) {
    selectRoom(rooms[0].id);
  }
  renderRooms();
}

async function loadRoomData(roomId) {
  if (!roomId) return;
  const [tasksRes, messagesRes] = await Promise.all([
    fetch(`/api/rooms/${roomId}/tasks`),
    fetch(`/api/rooms/${roomId}/messages`)
  ]);

  state.tasks = await tasksRes.json();
  state.messages = await messagesRes.json();
  renderBoard();
  renderMessages();
}

async function selectRoom(roomId) {
  state.activeRoomId = roomId;
  renderRooms();
  await loadRoomData(roomId);
  socket.emit('join-room', roomId);
}

socket.on('room-update', async () => {
  if (state.activeRoomId) {
    await loadRoomData(state.activeRoomId);
  }
});

const savedUser = localStorage.getItem('teamboard-user');
if (savedUser) {
  try {
    state.user = JSON.parse(savedUser);
  } catch (error) {
    localStorage.removeItem('teamboard-user');
  }
}

render();
if (state.user) {
  loadRooms();
}
