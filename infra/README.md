# infra

Production infrastructure-as-code is added once the hosting decision is made (docs/19_M6_PLAN.md, M6.7).

For development, `docker-compose.yml` runs the PostgreSQL that `apps/api` and its tests use:

```bash
docker compose -f infra/docker-compose.yml up -d
```

It listens on 127.0.0.1:5432 with trust authentication, so it must never be exposed beyond the developer machine.
