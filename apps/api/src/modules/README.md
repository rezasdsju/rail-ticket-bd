# API modules

Each business module lives in its own folder and follows the layering from
`docs/ARCHITECTURE.md`:

```text
<module>/
  <feature>.router.ts
  <feature>.controller.ts
  <feature>.service.ts
  <feature>.repository.ts
  public.ts
```

Rules:

- Controllers never touch repositories directly; services never touch `req`/`res`.
- A module may call another module's **service interface** through its `public.ts`
  façade, never its repository or collection.
- No circular module imports.
- Cross-module writes follow `payments → bookings`, `bookings → inventory`;
  `notifications` receives events and never initiates them.
- Domain failures are raised as `AppError` from `shared/errors/app-error.ts`; the
  centralized error middleware formats responses.

`platform` is the only module initialized in the foundation phase (health
checks). Business modules (`auth`, `catalog`, `inventory`, `bookings`,
`payments`, `notifications`, `admin`) are introduced by the roadmap milestones.
