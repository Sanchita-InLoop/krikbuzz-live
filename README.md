# Krikbuzz Live

Real-time cricket match centre.

## Day 1 Setup (Backend Scaffold, Database Schema & JWT Auth)

### Prerequisites
- Node.js 20+ (LTS)
- npm

### Installation & Configuration

1. Navigate to the backend directory and install dependencies:
   ```bash
   cd backend
   npm install
   ```

2. Copy the example environment file and adjust values as needed:
   ```bash
   cp .env.example .env
   ```

   Environment variables:
   - `PORT` (default: `4000`)
   - `JWT_SECRET` (default: `dev-secret-change-in-production` — change this in production)
   - `DB_PATH` (default: `./krikbuzz.db`)

### Running the Server

- Production start:
  ```bash
  npm start
  ```
- Development (watch mode):
  ```bash
  npm run dev
  ```

On startup, the SQLite database is initialized automatically in WAL mode with foreign keys enabled, all core tables are created (`users`, `matches`, `balls`, `predictions`, `chat_messages`), and a default live match (`id = 'demo'`) is seeded.

### Available Endpoints (Day 1)

- `GET /api/health` — Returns `{ "status": "ok" }`
- `POST /api/auth/signup` — Body: `{ "email", "password", "name" }` → Creates a `'fan'` user and returns `{ token, user }`
- `POST /api/auth/login` — Body: `{ "email", "password" }` → Authenticates user and returns `{ token, user }`
