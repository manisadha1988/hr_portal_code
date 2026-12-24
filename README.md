# HR Portal & Payroll

Jurisdiction-neutral HR and payroll monorepo.

## Services

- Backend: FastAPI at `http://localhost:8000`
- API docs: `http://localhost:8000/docs`
- Frontend: Vite at `http://localhost:5173`
- PostgreSQL: local port `5432`
- Redis: local port `6379`

## Local Development

```bash
cd backend
python3.12 -m venv .venv
source .venv/bin/activate
pip install -e '.[dev]'
cp .env.example .env
alembic upgrade head
uvicorn app.main:app --reload
```

Frontend:

```bash
cd frontend
npm install
npm run dev
```

Docker:

```bash
docker compose up --build
```

Production should replace local PostgreSQL credentials and provide the Neon `DATABASE_URL` using `asyncpg`.
