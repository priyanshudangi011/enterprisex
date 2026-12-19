# EnterpriseX Deployment Guide & Free-Tier Assessment

## Local Containerized Deployment (Docker Compose)
Reproducible isolated stack on Project 08 ports:
- `enterprisex-web`: `3080`
- `enterprisex-api`: `4080`
- `enterprisex-finance-engine`: `8081`
- `enterprisex-bi-ai`: `8082`
- `enterprisex-postgres`: `5438` (persistent volume `enterprisex_pg_data`)
- `enterprisex-redis`: `6388` (persistent volume `enterprisex_redis_data`)
- `enterprisex-worker`: durable outbox & reservation expiry processor
- `enterprisex-migrate-seed`: one-shot schema push, SQL triggers, and idempotent seed

Run:
```bash
cp .env.example .env
docker compose up -d --build
```

## Free Cloud Deployment Considerations & Quota Notes
- **Previous projects** (WorkSphere, MediCore, MarketSphere, EduSphere, ClientSphere, PeopleCore) already consume free-tier PostgreSQL/Redis/hosting quotas and are strictly untouched.
- **Recommended Independent Free Topology (when quotas allow):**
  1. Frontend (`apps/web`): Vercel Hobby / Cloudflare Pages / Render Static.
  2. Express API (`apps/api`): Render Free Web Service or Koyeb Free (Dockerfile: `infra/docker/Dockerfile.api`).
  3. Python Services: Can be run as two containers (`Dockerfile.finance`, `Dockerfile.bi`) or mounted together on one ASGI app to stay within free service counts.
  4. PostgreSQL: Fresh isolated free Neon/Supabase database (never sharing previous projects).
  5. Redis: Upstash free TLS Redis (`rediss://...`). If unavailable within free quotas, the API and Worker automatically operate in **durable PostgreSQL outbox fallback mode** without degrading core accounting correctness.
- **Honest Status:** Cloud deployment requires interactive provider account auth/quota verification; no fake public URLs are claimed. See `SUBMISSION_TRACEABILITY_REPORT.md` for live verification status.
