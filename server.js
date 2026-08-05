const express = require('express');
const http = require('http');
const path = require('path');
const bcrypt = require('bcryptjs');
const { Server } = require('socket.io');
const sqlite3 = require('sqlite3').verbose();

const app = express();
const server = http.createServer(app);
const io = new Server(server);
const DB_PATH = path.join(__dirname, 'data.sqlite');

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const db = new sqlite3.Database(DB_PATH);

function run(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function (err) {
      if (err) return reject(err);
      resolve(this);
    });
  });
}

function get(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => {
      if (err) return reject(err);
      resolve(row);
    });
  });
}

function all(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => {
      if (err) return reject(err);
      resolve(rows);
    });
  });
}

async function initDatabase() {
  await run(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL,
      password TEXT NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await run(`
    CREATE TABLE IF NOT EXISTS rooms (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      created_by INTEGER,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await run(`
    CREATE TABLE IF NOT EXISTS tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      room_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'todo',
      created_by INTEGER,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await run(`
    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      room_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      username TEXT NOT NULL,
      text TEXT NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);

  const existingRoom = await get('SELECT id FROM rooms WHERE name = ?', ['General']);
  if (!existingRoom) {
    await run('INSERT INTO rooms (name, created_by) VALUES (?, ?)', ['General', null]);
  }
}

app.post('/api/register', async (req, res) => {
  const username = (req.body.username || '').trim();
  const password = String(req.body.password || '').trim();

  if (!username || !password) {
    return res.status(400).json({ error: 'Имя и пароль обязательны' });
  }

  try {
    const hashed = await bcrypt.hash(password, 10);
    const result = await run('INSERT INTO users (username, password) VALUES (?, ?)', [username, hashed]);
    res.json({ id: result.lastID, username });
  } catch (err) {
    if (err.message.includes('UNIQUE')) {
      return res.status(409).json({ error: 'Пользователь уже существует' });
    }
    console.error(err);
    res.status(500).json({ error: 'Ошибка регистрации' });
  }
});

app.post('/api/login', async (req, res) => {
  const username = (req.body.username || '').trim();
  const password = String(req.body.password || '').trim();

  if (!username || !password) {
    return res.status(400).json({ error: 'Имя и пароль обязательны' });
  }

  try {
    const user = await get('SELECT * FROM users WHERE username = ?', [username]);
    if (!user) return res.status(401).json({ error: 'Неверные данные' });

    const ok = await bcrypt.compare(password, user.password);
    if (!ok) return res.status(401).json({ error: 'Неверные данные' });

    res.json({ id: user.id, username: user.username });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Ошибка входа' });
  }
});

app.get('/api/rooms', async (_req, res) => {
  const rooms = await all('SELECT * FROM rooms ORDER BY id');
  res.json(rooms);
});

app.post('/api/rooms', async (req, res) => {
  const name = (req.body.name || '').trim();
  const userId = req.body.userId || null;

  if (!name) return res.status(400).json({ error: 'Название комнаты обязательно' });

  try {
    const result = await run('INSERT INTO rooms (name, created_by) VALUES (?, ?)', [name, userId]);
    res.json({ id: result.lastID, name, created_by: userId });
  } catch (err) {
    if (err.message.includes('UNIQUE')) {
      return res.status(409).json({ error: 'Комната уже существует' });
    }
    console.error(err);
    res.status(500).json({ error: 'Ошибка создания комнаты' });
  }
});

app.get('/api/rooms/:id/tasks', async (req, res) => {
  const tasks = await all('SELECT * FROM tasks WHERE room_id = ? ORDER BY id DESC', [req.params.id]);
  res.json(tasks);
});

app.get('/api/rooms/:id/messages', async (req, res) => {
  const messages = await all('SELECT * FROM messages WHERE room_id = ? ORDER BY id ASC', [req.params.id]);
  res.json(messages);
});

app.post('/api/rooms/:id/tasks', async (req, res) => {
  const title = (req.body.title || '').trim();
  const status = req.body.status || 'todo';
  const createdBy = req.body.userId || null;

  if (!title) return res.status(400).json({ error: 'Название задачи обязательно' });

  try {
    const result = await run('INSERT INTO tasks (room_id, title, status, created_by) VALUES (?, ?, ?, ?)', [req.params.id, title, status, createdBy]);
    const task = { id: result.lastID, room_id: Number(req.params.id), title, status, created_by: createdBy };
    io.to(req.params.id).emit('room-update', { type: 'task-created', task });
    res.json(task);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Ошибка создания задачи' });
  }
});

app.put('/api/tasks/:id', async (req, res) => {
  const taskId = req.params.id;
  const status = req.body.status;

  try {
    const task = await get('SELECT * FROM tasks WHERE id = ?', [taskId]);
    if (!task) return res.status(404).json({ error: 'Задача не найдена' });

    await run('UPDATE tasks SET status = ? WHERE id = ?', [status, taskId]);
    const updated = { ...task, status };
    io.to(String(task.room_id)).emit('room-update', { type: 'task-updated', task: updated });
    res.json(updated);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Ошибка обновления задачи' });
  }
});

app.post('/api/rooms/:id/messages', async (req, res) => {
  const text = (req.body.text || '').trim();
  const userId = req.body.userId || null;
  const username = req.body.username || 'Unknown';

  if (!text) return res.status(400).json({ error: 'Текст сообщения обязателен' });

  try {
    const result = await run('INSERT INTO messages (room_id, user_id, username, text) VALUES (?, ?, ?, ?)', [req.params.id, userId, username, text]);
    const message = { id: result.lastID, room_id: Number(req.params.id), user_id: userId, username, text, created_at: new Date().toISOString() };
    io.to(req.params.id).emit('room-update', { type: 'message-created', message });
    res.json(message);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Ошибка отправки сообщения' });
  }
});

io.on('connection', (socket) => {
  socket.on('join-room', (roomId) => {
    socket.join(String(roomId));
  });
});

async function start() {
  await initDatabase();
  server.listen(3000, () => {
    console.log('Server running on http://localhost:3000');
  });
}

start().catch((err) => {
  console.error(err);
  process.exit(1);
});
