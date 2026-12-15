# Railway Ticket Booking

A railway ticket booking platform for searching trains, reserving seats, and managing bookings. The MVP design covers passenger, operator, and admin workflows.

**Status:** Foundation initialized — Next.js web shell and Express API scaffold are running with MongoDB configuration, environment validation, structured logging, centralized error handling, health checks, and lint/format tooling. Business features are not implemented yet.

## Quick start

Requires Node.js 22+ and npm.

```powershell
npm install
Copy-Item apps/api/.env.example apps/api/.env
Copy-Item apps/web/.env.example apps/web/.env
npm run dev
```

- Web: http://127.0.0.1:3000
- API: http://127.0.0.1:4000 (liveness: `/api/health`, readiness: `/api/health/ready`)

A MongoDB replica set is required for readiness to return 200 and for all future
booking work; the API starts in a degraded state and reports `503 not_ready`
until the database is reachable. See [Project setup](docs/PROJECT_SETUP.md).

## Documentation

- [Development roadmap](docs/DEVELOPMENT_ROADMAP.md)
- [Project setup](docs/PROJECT_SETUP.md)
- [Project overview](docs/PROJECT_OVERVIEW.md)
- [Requirements](docs/REQUIREMENTS.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Database design](docs/DATABASE_DESIGN.md)
- [Technical decisions](docs/TECHNICAL_DECISIONS.md)
- [OpenAPI specification](docs/openapi.yaml)
