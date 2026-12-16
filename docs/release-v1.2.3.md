# v1.2.3 — The same build runs on any cloud

Nothing changes for a teacher or a student in this release. It is about where the
board can be hosted, and about one setting that was quietly load-bearing.

## The server recognises its platform on its own

Running behind a platform's load balancer inverts three of the assumptions the
classroom build is built on, and all three fail in the quiet direction — the app
starts, answers locally, and is unreachable or mis-rate-limited from outside:

- **The port.** On a school network, drifting to the next free port when 3000 is
  taken is helpful. On a platform it is fatal: the router forwards only to the
  port it assigned, so a server that quietly moved looks dead.
- **TLS.** The platform already terminates HTTPS with a real certificate.
  Serving our own self-signed one behind it double-wraps the connection.
- **The client address.** Every request arrives from the proxy, so without
  `trust proxy` the rate limiter sees one address for the whole internet and
  locks everyone out together.

Until now those three only switched over when somebody remembered to set
`QA_CLOUD=true`. That is exactly how the Azure deployment works — and it works
because the setting is there, not because the server knew where it was running.
Azure was never detected; neither were Cloud Run, Container Apps or Heroku.

The server now recognises eight platforms by a marker each one sets itself:

| Platform | Marker | Path that survives a redeploy |
| :--- | :--- | :--- |
| Azure App Service | `WEBSITE_SITE_NAME` | `/home/data` |
| Azure Container Apps | `CONTAINER_APP_NAME` | the volume you mount |
| Google Cloud Run | `K_SERVICE` | the volume you mount |
| Fly.io | `FLY_APP_NAME` | `/data` |
| Render | `RENDER` | the disk you attach |
| Railway | `RAILWAY_ENVIRONMENT` | the volume you mount |
| Heroku | `DYNO` | none |
| Kubernetes | `KUBERNETES_SERVICE_HOST` | the `PersistentVolumeClaim` |

The specific ones are checked first on purpose: Container Apps and Cloud Run both
run on Kubernetes underneath, and the generic marker would otherwise swallow them
and report something less useful.

`QA_CLOUD` is still there, and still wins in both directions — it is now the
override for a host that is not on the list, rather than a step you have to
remember on a host that is.

## The data warning tells you what to do about it

The most expensive mistake on any of these platforms is an ephemeral filesystem:
SQLite appears to work perfectly until the first redeploy wipes every question,
and the generated teacher password with it.

The server already warned when `QA_DATA_DIR` was unset. The warning now names
the platform's own persistent path where there is a single answer, so on Azure it
says `/home/data` instead of advice nobody can act on. On Heroku it says there is
no such path at all, because there isn't one.

## A Render blueprint, and notes for everything else

`render.yaml` is new: the same `Dockerfile`, a 1 GB disk at `/data`, a health
check, and the two secrets marked so Render asks for them instead of reading them
out of the repository.

`CLOUD.md` gains an **Outras nuvens** section for the platforms that don't get a
step-by-step: what any container service needs to know (the port comes from
`PORT`, the health check is `/healthz`, mount a disk and point `QA_DATA_DIR` at
it, `SIGTERM` is handled), and the one limit that holds everywhere.

That limit is worth repeating here: **one instance only**. The list of connected
students lives in the memory of the process. With two instances, half a class
would not see the other half's questions. This is true of the multiple classrooms
added in v1.2.2 as well — each room keeps its own list of listeners, but all of
them live in the same process. Fix the instance count at 1 before enabling
autoscaling anywhere.

## Also

- `.env.example` documents `QA_TRANSLATE_FALLBACK_URL` and
  `QA_TRANSLATE_FALLBACK_API_KEY`, which shipped in v1.2.2 without being written
  down anywhere a reader would look for them.
- The Azure environment table in `CLOUD.md` no longer lists `QA_CLOUD` as
  something you must set.
- The v1.2.2 notes said the release was local only and had not been deployed.
  It has been deployed since, so the paragraph now says what is actually true,
  including that automatic translation is deliberately off on the public site.
