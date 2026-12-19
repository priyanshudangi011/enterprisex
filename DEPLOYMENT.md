# EnterpriseX deployment and free-tier capacity

Project 08 has independent local Docker resources. Start the stack from a new database with `docker compose up -d --build`. The local frontend is on 3080, Express on 4080, Python Finance on 8081, Python BI on 8082, PostgreSQL on 5438 and Redis on 6388. See [migration review](docs/MIGRATION_REVIEW.md) before using an existing schema-push database.

## Cloud configuration

The synthetic demo uses one Render Free web service in Oregon. Next.js terminates application routing behind Render HTTPS and forwards Express and two independent FastAPI processes over loopback. The same container runs the PostgreSQL outbox worker. Both Python services require a service token for protected endpoints. The publicly accessible synthetic evaluator has read-only ERP permissions. The deployment is built from the EnterpriseX governance branch and uses `infra/docker/Dockerfile.demo`. Credentials are injected through deployment configuration.

The live Render deploy is `dep-dcj649ek1f9s73a7cgv0` from application commit [950e7d2](https://github.com/priyanshudangi011/enterprisex/commit/950e7d249219bdc76493e0fbdf2f372042176646). Its [hosted CI run](https://github.com/priyanshudangi011/enterprisex/actions/runs/50478546132) passed all three jobs.

A dedicated PostgreSQL 16 database was provisioned on Neon Free in AWS Oregon. PostgreSQL traffic uses TLS. The existing Render Free PostgreSQL instance, Render Free Key Value instance and Upstash Free Redis database occupy their respective account slots. EnterpriseX uses the PostgreSQL outbox with Redis omitted.

## Public HTTPS endpoints

- [Frontend and read-only evaluator](https://enterprisex-project-08.onrender.com/)
- [Express readiness](https://enterprisex-project-08.onrender.com/api/v1/ready) and [OpenAPI 3.1](https://enterprisex-project-08.onrender.com/api/v1/openapi.json)
- [Swagger UI](https://enterprisex-project-08.onrender.com/api/docs/index.html)
- [Python Finance Engine](https://enterprisex-project-08.onrender.com/services/finance/health)
- [Python BI and AI](https://enterprisex-project-08.onrender.com/services/bi/health)

Set `MIGRATION_DATABASE_URL` to the direct Neon endpoint for pending migrations. The application uses a pooled `DATABASE_URL`. Startup verifies recorded migration checksums. All three migrations are applied on Neon. An idle PgBouncer connection held Prisma's advisory lock during early redeployments. Deploys with matching migration history start without requesting another migration lock. Reconcile the idle session before a future migration if the lock persists.

## Cost and limits

The user confirmed 720.03 of 750 free instance hours and about 4.953 of 5 GB of outbound bandwidth remained before deployment. No payment method is on file. Current and projected December charges were $0.00. The build-minute counter was unavailable. Free Render instances can sleep after idle periods and share workspace quotas, so the demo can be unavailable during cold starts or quota exhaustion. Background work pauses while the free instance sleeps. Next.js, Express and both Python services share one compute instance.

See [Render Free limits](https://render.com/docs/free), [Neon Free pricing](https://neon.com/pricing) and [Upstash Redis pricing](https://upstash.com/pricing/redis).
