# StridePulse — Python FastAPI + PostgreSQL (`pgvector`) Backend

This directory provides a complete, drop-in **Python + FastAPI + Pydantic + PostgreSQL (`pgvector`) + NumPy** backend implementing every StridePulse REST and SSE endpoint (`/api/data/*` and `/api/ai/*`).

Use this when running StridePulse locally or deploying your portfolio repository with the **Python · FastAPI · PostgreSQL · React** stack.

## Architecture

- `main.py` — FastAPI routes, Firebase Admin ID token verification (`Depends(require_auth)`), SSE streaming AI Coach, and Gemini structured generation.
- `schemas.py` — Pydantic v2 request validation models for activities, training plans, meals, recovery logs, and RAG search.
- `db.py` — Parameterized PostgreSQL connection pool (`psycopg_pool`) and native `pgvector` cosine distance (`<=>`) retrieval.
- `rag.py` — NumPy L2 vector normalization, lexical scoring, 80/20 hybrid reranker, and `gemini-embedding-2` batch embeddings.
- `schema.sql` — PostgreSQL + `pgvector` DDL (`vector(256)` column and foreign keys).

## Local Setup

### 1. Start PostgreSQL with `pgvector`

```bash
createdb stridepulse
psql -d stridepulse -f backend-fastapi/schema.sql
```

*(Or run via Docker: `docker run -d --name stridepulse-pg -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=stridepulse -p 5432:5432 pgvector/pgvector:pg16`)*

### 2. Configure Environment Variables

Create `.env` inside `backend-fastapi/`:

```env
GEMINI_API_KEY=your_gemini_api_key
SQL_HOST=localhost
SQL_PORT=5432
SQL_DB_NAME=stridepulse
SQL_USER=postgres
SQL_PASSWORD=postgres
CORS_ORIGINS=http://localhost:5173
```

### 3. Install Python Dependencies & Run FastAPI

```bash
cd backend-fastapi
python -m venv .venv
source .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install -r requirements.txt
uvicorn main:app --reload --port 8000
```

Interactive Swagger / OpenAPI docs are available automatically at `http://localhost:8000/docs`.

### 4. Run the React Frontend against FastAPI

In a second terminal at the project root, set `VITE_API_PROXY=http://localhost:8000` (or point Vite's `/api` proxy to port `8000`) and run:

```bash
npm install
npx vite --port 5173
```
