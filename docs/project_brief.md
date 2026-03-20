# 🧠 Project Brief: Runtime Manager (MVP)

## 🎯 Goal

Build a **desktop application** that allows users to:

> Start, monitor, and switch between multiple development projects (“runtimes”) in one unified interface.

The product replaces:

* terminal tab chaos
* multiple IDE windows
* guessing what is running where

---

## 🧩 Core Concept

### Runtime Instance

A **Runtime Instance** represents a *running project* and its live state.

Each runtime includes:

* running processes (dev server, workers, etc.)
* logs (stdout/stderr)
* accessible URLs (localhost endpoints)
* git state (branch, dirty status)

---

### System Model (MVP Scope)

```ts
type RuntimeInstance = {
  id: string
  name: string
  path: string
  status: "running" | "stopped" | "error"

  processes: Process[]
  logs: string[]
  urls: string[]

  git: {
    branch: string
    dirty: boolean
  }
}
```

---

## 🖥️ Product Scope (MVP)

### ❗ Important Constraints

* NO AI / agents
* NO system graph
* NO multi-context intelligence
* NO complex git features

Focus ONLY on:

> runtime visibility + control

---

## 🧱 UI Specification

### Layout

```
┌──────────────────────────────────────────────┐
│ Sidebar (Runtimes) │ Main View               │
│                    │                         │
│ ● Project A        │ Tabs: Logs | URLs |     │
│ ● Project B        │       Processes | Git   │
│ ○ Project C        │                         │
│                    │ [Active Runtime Data]   │
└──────────────────────────────────────────────┘
```

---

### Sidebar (Runtime List)

Each item:

```
● Project A   (running)
○ Project B   (stopped)
● Project C   (error)
```

#### Interactions:

* Click → set active runtime
* Right-click:

    * Start
    * Stop
    * Restart
    * Remove

#### Add Project:

* Select folder
* Auto-detect project type
* Save config

---

### Main View (Runtime Detail)

Tabs:

#### 1. Logs (default)

* Live streaming logs
* Scrollable
* Clear button

#### 2. URLs

* List detected endpoints
* Click → open browser

#### 3. Processes

* Show running/stopped processes
* Start/stop per process

#### 4. Git

* Current branch
* Dirty/clean state
* Button: open in GitHub

---

## ⚙️ Backend Responsibilities

### Process Management

* Start process:

    * e.g. `npm run dev`, `python manage.py runserver`
* Stop / restart
* Track PID
* Capture stdout/stderr
* Stream logs to UI

---

### Project Detection (basic heuristics)

* `package.json` → Node → `npm run dev`
* `docker-compose.yml` → `docker compose up`
* `manage.py` → Django → `python manage.py runserver`

Fallback:

* ask user for command

---

### Event System

Backend emits:

* logs
* status changes
* process updates

Frontend listens and updates UI.

---

## 🧪 Tech Stack

### Desktop Framework

* Tauri

### Frontend

* React + TypeScript
* Tailwind (optional)

### Backend

* Rust (Tauri commands)

---

## 🔗 Communication

Frontend → Backend:

```ts
invoke("start_project", { path })
```

Backend → Frontend:

```ts
emit("log", data)
```

---

## 📁 Data Persistence

Store projects locally (JSON):

```json
[
  {
    "name": "Project A",
    "path": "/Users/.../project-a",
    "startCommand": "npm run dev",
    "port": 3000
  }
]
```

---

## 🚀 Build Plan

### Phase 1 (Day 1–2)

* Sidebar UI
* Add/remove projects
* Select active runtime

### Phase 2 (Day 3)

* Start/stop processes
* Log streaming

### Phase 3 (Day 4)

* URLs tab
* Basic auto-detection

### Phase 4 (Day 5)

* Git info
* Persistence (save/load projects)

---

## ⚠️ Non-Goals (for now)

* AI agents
* system graph / architecture view
* cross-project intelligence
* advanced debugging
* deployment tooling

---

## 🧠 Product Definition (1-liner)

> A desktop app that centralizes and manages all running development projects as first-class runtime instances.

---

## 🔥 Key Differentiator

Unlike traditional IDEs:

* This tool manages **running systems**, not just files
* Multiple projects can run simultaneously
* Users switch between **live runtimes**, not folders

---

## 💡 Future Extensions (NOT in MVP)

* context system (problem-based views)
* agent integration (debugging, reasoning)
* system graph (services, dependencies)
* cross-runtime linking
* simulation/testing layer

---

## ✅ Success Criteria

The MVP is successful if:

* User can add 2–3 projects
* Start them from the app
* See logs without terminal
* Switch between them instantly
* Know what is running at all times

---

## 🧠 Philosophy

> The tool should reduce cognitive load by making runtime state visible and centralized.

---

TODO: fix npm run tauri dev