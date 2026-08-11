# AUTOMATED — server + app, one deploy

A small Express + SQLite API that also serves the app itself (everything in
`public/`). Deploy this one folder and you get a single URL — teacher and
students all just open that link in a browser, no separate frontend hosting
needed. One teacher creates a class and gets a 6-character join code; any
student who enters that code sees the teacher's posted assignments and
reports their own progress back.

No external database to set up — it's a single `data.sqlite` file created
next to `server.js` the first time you run it. Back that file up if you care
about the data (it holds classes, assignments, students, and completion status).

## Run it locally (to test)

```bash
cd server
npm install
npm start
```

Server listens on `http://localhost:3000` by default (set `PORT` env var to change it).
Check it's alive: `http://localhost:3000/api/health` should return `{"ok":true}`.

## Deploy it somewhere real (so phones can reach it)

The easiest free option is **Render**:

1. Put this whole `server/` folder (including `public/`) in its own GitHub repo
2. Go to https://dashboard.render.com → **New → Web Service**
3. Connect the repo, set:
   - **Build command:** `npm install`
   - **Start command:** `npm start`
4. Deploy. Render gives you one URL like `https://automated-server-xxxx.onrender.com`
   — that's the whole app (teacher and student view both live there). Open it
   in a browser and it just works, no extra config.
5. **Important:** free Render services also need a **persistent disk** or the
   SQLite file resets on every restart. Add one disk (1 GB is plenty) mounted
   at `/opt/render/project/src` in the service's Disks settings — otherwise
   your classes/assignments vanish whenever Render restarts the service (which
   it does periodically on the free tier after inactivity).

**Railway** (railway.app) works the same way and includes a persistent volume
by default on its free trial — arguably simpler if you'd rather not fuss with
Render's disk settings.

If you already have your own VPS: copy this folder over, run
`npm install && npm start`, and put it behind a process manager (`pm2 start server.js`)
and a reverse proxy (nginx) with HTTPS (e.g. via Certbot).

## One URL for everyone

Because the app now lives in `public/` and is served by this same Express
server, there's nothing to "wire up" — `index.html` already talks to whatever
origin it was loaded from. Just share the one deployed URL with your students;
that's the whole setup.

## What syncs and what doesn't

- **Syncs across devices:** the teacher's posted assignments (name + deadline),
  and each student's status on those (pending/in-progress/complete/failed) —
  visible to the teacher via `GET /api/classes/:joinCode/status` (send the
  teacher token as `Authorization: Bearer <token>`, found in the browser's
  localStorage under `automated_class_info` on the teacher's device).
- **Stays local to each device:** a student's own personal tasks (the ones
  added in Student view without a teacher), sound preferences, and timers.
- **No accounts/passwords:** the join code + a private "teacher token" (kept
  only in the teacher's browser storage) are the only access control. Anyone
  with the join code can see and join that class — fine for a classroom
  setting, not meant for anything sensitive.
