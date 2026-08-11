// AUTOMATED — backend server
// A small Express + SQLite API that lets one teacher's posted assignments
// sync to every student device that has joined their class code, and lets
// the teacher see (roughly) who has completed what.
//
// Run locally:   npm install && npm start   (defaults to port 3000)
// Data lives in:  ./data.sqlite (created automatically, safe to back up)

const express = require('express');
const cors = require('cors');
const path = require('path');
const crypto = require('crypto');
const Database = require('better-sqlite3');

const PORT = process.env.PORT || 3000;
const db = new Database(path.join(__dirname, 'data.sqlite'));
db.pragma('journal_mode = WAL');

db.exec(`
  CREATE TABLE IF NOT EXISTS classes (
    id TEXT PRIMARY KEY,
    join_code TEXT UNIQUE NOT NULL,
    teacher_token TEXT NOT NULL,
    teacher_name TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS assignments (
    id TEXT PRIMARY KEY,
    class_id TEXT NOT NULL,
    name TEXT NOT NULL,
    due_date TEXT,
    posted_at INTEGER NOT NULL,
    FOREIGN KEY (class_id) REFERENCES classes(id)
  );
  CREATE TABLE IF NOT EXISTS students (
    id TEXT PRIMARY KEY,
    class_id TEXT NOT NULL,
    name TEXT,
    joined_at INTEGER NOT NULL,
    FOREIGN KEY (class_id) REFERENCES classes(id)
  );
  CREATE TABLE IF NOT EXISTS completions (
    assignment_id TEXT NOT NULL,
    student_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    interval_minutes INTEGER,
    interval_label TEXT,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (assignment_id, student_id)
  );
`);

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

function newId(prefix) {
  return prefix + '_' + crypto.randomBytes(9).toString('hex');
}

function newJoinCode() {
  // 6-character, human-friendly (no 0/O/1/I confusion)
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let code;
  const exists = db.prepare('SELECT 1 FROM classes WHERE join_code = ?');
  do {
    code = Array.from({ length: 6 }, () => alphabet[crypto.randomInt(alphabet.length)]).join('');
  } while (exists.get(code));
  return code;
}

function requireTeacher(req, res, next) {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const cls = db.prepare('SELECT * FROM classes WHERE join_code = ? AND teacher_token = ?')
    .get(req.params.joinCode, token);
  if (!cls) return res.status(401).json({ error: 'Invalid or missing teacher token' });
  req.cls = cls;
  next();
}

// ---------- Teacher: create a class, get a join code + secret token ----------
app.post('/api/classes', (req, res) => {
  const id = newId('cls');
  const joinCode = newJoinCode();
  const teacherToken = crypto.randomBytes(24).toString('hex');
  const teacherName = (req.body && req.body.teacherName) || null;
  db.prepare('INSERT INTO classes (id, join_code, teacher_token, teacher_name, created_at) VALUES (?,?,?,?,?)')
    .run(id, joinCode, teacherToken, teacherName, Date.now());
  res.json({ classId: id, joinCode, teacherToken });
});

// ---------- Anyone: look up a class by join code (used by students to join) ----------
app.get('/api/classes/:joinCode', (req, res) => {
  const cls = db.prepare('SELECT id, join_code, teacher_name, created_at FROM classes WHERE join_code = ?')
    .get(req.params.joinCode);
  if (!cls) return res.status(404).json({ error: 'No class with that code' });
  res.json(cls);
});

// ---------- Student: join a class, get a student id ----------
app.post('/api/classes/:joinCode/join', (req, res) => {
  const cls = db.prepare('SELECT * FROM classes WHERE join_code = ?').get(req.params.joinCode);
  if (!cls) return res.status(404).json({ error: 'No class with that code' });
  const id = newId('stu');
  const name = (req.body && req.body.name) || null;
  db.prepare('INSERT INTO students (id, class_id, name, joined_at) VALUES (?,?,?,?)')
    .run(id, cls.id, name, Date.now());
  res.json({ studentId: id, classId: cls.id });
});

// ---------- Teacher: post a new assignment ----------
app.post('/api/classes/:joinCode/assignments', requireTeacher, (req, res) => {
  const { name, dueDate } = req.body || {};
  if (!name || !dueDate) return res.status(400).json({ error: 'name and dueDate are required' });
  const id = newId('asg');
  db.prepare('INSERT INTO assignments (id, class_id, name, due_date, posted_at) VALUES (?,?,?,?,?)')
    .run(id, req.cls.id, name, dueDate, Date.now());
  res.json({ id, name, dueDate, postedAt: Date.now() });
});

// ---------- Teacher: delete an assignment ----------
app.delete('/api/classes/:joinCode/assignments/:id', requireTeacher, (req, res) => {
  db.prepare('DELETE FROM assignments WHERE id = ? AND class_id = ?').run(req.params.id, req.cls.id);
  db.prepare('DELETE FROM completions WHERE assignment_id = ?').run(req.params.id);
  res.json({ ok: true });
});

// ---------- Anyone with the code: fetch the assignment list (students poll this) ----------
app.get('/api/classes/:joinCode/assignments', (req, res) => {
  const cls = db.prepare('SELECT * FROM classes WHERE join_code = ?').get(req.params.joinCode);
  if (!cls) return res.status(404).json({ error: 'No class with that code' });
  const rows = db.prepare('SELECT id, name, due_date as dueDate, posted_at as postedAt FROM assignments WHERE class_id = ? ORDER BY posted_at DESC')
    .all(cls.id);
  res.json(rows);
});

// ---------- Student: report their own status on an assignment ----------
app.post('/api/assignments/:id/status', (req, res) => {
  const { studentId, status, intervalMinutes, intervalLabel } = req.body || {};
  if (!studentId || !status) return res.status(400).json({ error: 'studentId and status are required' });
  db.prepare(`
    INSERT INTO completions (assignment_id, student_id, status, interval_minutes, interval_label, updated_at)
    VALUES (?,?,?,?,?,?)
    ON CONFLICT(assignment_id, student_id) DO UPDATE SET
      status = excluded.status,
      interval_minutes = excluded.interval_minutes,
      interval_label = excluded.interval_label,
      updated_at = excluded.updated_at
  `).run(req.params.id, studentId, status, intervalMinutes || null, intervalLabel || null, Date.now());
  res.json({ ok: true });
});

// ---------- Teacher: see completion status across all students ----------
app.get('/api/classes/:joinCode/status', requireTeacher, (req, res) => {
  const rows = db.prepare(`
    SELECT a.id as assignmentId, a.name, a.due_date as dueDate,
           c.student_id as studentId, s.name as studentName, c.status, c.updated_at as updatedAt
    FROM assignments a
    LEFT JOIN completions c ON c.assignment_id = a.id
    LEFT JOIN students s ON s.id = c.student_id
    WHERE a.class_id = ?
    ORDER BY a.posted_at DESC
  `).all(req.cls.id);
  res.json(rows);
});

app.get('/api/health', (req, res) => res.json({ ok: true }));

// Anything that isn't an API route falls through to the app itself
app.get(/^(?!\/api\/).*/, (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, () => console.log(`AUTOMATED server listening on port ${PORT}`));
