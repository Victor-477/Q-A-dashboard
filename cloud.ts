/**
 * Cloud-mode adjustments.
 *
 * Running behind a platform load balancer inverts several assumptions the
 * classroom build makes:
 *
 * - **Port.** On a LAN, drifting to the next free port when 3000 is taken is
 *   helpful. On a platform it is fatal: the router forwards only to the port it
 *   assigned, so a server that quietly moved looks dead. Cloud mode binds
 *   exactly once and fails loudly.
 * - **TLS.** The platform already terminates HTTPS with a real certificate.
 *   Serving our own self-signed certificate behind it would double-wrap the
 *   connection and break the proxy, so TLS is forced off.
 * - **Client IP.** Every request arrives from the proxy. Without `trust proxy`
 *   the rate limiter would see one address for the whole internet and lock
 *   everyone out together.
 *
 * Every one of those is wrong in the quiet direction: the app starts, answers
 * locally, and is unreachable or mis-rate-limited from outside. That is why
 * each platform is recognised by a marker it sets itself rather than by a
 * setting somebody has to remember — `QA_CLOUD` stays as the override for a
 * host that is not on this list.
 */

interface Platform {
  /** Environment variable the platform defines on its own. */
  readonly marker: string;
  /** Shown in the startup banner. */
  readonly name: string;
  /**
   * Where data survives a redeploy on this platform, when there is one single
   * answer. Left out where it depends on a volume the operator mounts, because
   * naming a path that is not actually mounted is worse than saying nothing.
   */
  readonly persistentPath?: string;
}

/**
 * Markers are checked in order, so the more specific platform wins: Azure
 * Container Apps and Cloud Run both run on Kubernetes underneath, and the
 * generic `KUBERNETES_SERVICE_HOST` would otherwise swallow them and report a
 * less useful name.
 */
const PLATFORMS: readonly Platform[] = [
  // Azure App Service. `/home` is the one path mounted on durable storage;
  // everything else, `/home/site/wwwroot` included, belongs to the deployment.
  { marker: "WEBSITE_SITE_NAME", name: "Azure App Service", persistentPath: "/home/data" },
  { marker: "CONTAINER_APP_NAME", name: "Azure Container Apps" },
  // Cloud Run and anything else built on Knative.
  { marker: "K_SERVICE", name: "Google Cloud Run" },
  { marker: "FLY_APP_NAME", name: "Fly.io", persistentPath: "/data" },
  { marker: "RENDER", name: "Render" },
  { marker: "RAILWAY_ENVIRONMENT", name: "Railway" },
  // Heroku dynos have no durable disk at all; the warning below says so.
  { marker: "DYNO", name: "Heroku" },
  { marker: "KUBERNETES_SERVICE_HOST", name: "Kubernetes" }
];

/** The platform whose marker is present, or null on a teacher's own machine. */
function detectPlatform(): Platform | null {
  return PLATFORMS.find(platform => Boolean(process.env[platform.marker]?.trim())) ?? null;
}

/**
 * True when the process is running on a hosting platform rather than a
 * teacher's machine. `QA_CLOUD` is the explicit switch, for a host that sets no
 * marker of its own; the rest are detected, so a plain deploy to any platform
 * above needs no extra configuration.
 */
export function isCloudMode() {
  const explicit = (process.env.QA_CLOUD ?? "").trim().toLowerCase();
  if (explicit === "true" || explicit === "1") {
    return true;
  }
  if (explicit === "false" || explicit === "0") {
    return false;
  }

  return detectPlatform() !== null;
}

/** Human-readable name of the detected platform, for the startup banner. */
export function platformName() {
  const platform = detectPlatform();
  if (!platform) {
    return "generic";
  }

  // The app's own name on the platform, where the marker happens to carry it.
  const instance = process.env[platform.marker]?.trim();
  const named = platform.marker === "WEBSITE_SITE_NAME" ||
    platform.marker === "CONTAINER_APP_NAME" ||
    platform.marker === "K_SERVICE" ||
    platform.marker === "FLY_APP_NAME" ||
    platform.marker === "RAILWAY_ENVIRONMENT";

  return named && instance ? `${platform.name} (${instance})` : platform.name;
}

/**
 * Warns about settings that silently lose data in the cloud.
 *
 * The most expensive mistake is an ephemeral filesystem: SQLite appears to work
 * perfectly until the first redeploy wipes every question — and the generated
 * teacher password with it.
 */
export function warnAboutCloudConfiguration(dataDirectory: string) {
  const warnings: string[] = [];
  const platform = detectPlatform();

  if (!process.env.TEACHER_PASSWORDS?.trim()) {
    warnings.push(
      "TEACHER_PASSWORDS is not set. A password was generated and stored in the " +
        "database. If the data directory is not on a persistent volume it will " +
        "change on every deploy. Set it as a secret instead."
    );
  }

  if (!process.env.QA_DATA_DIR?.trim()) {
    // Naming the platform's own path turns a warning nobody can act on into one
    // line somebody can paste into the settings.
    const remedy = platform?.persistentPath
      ? `On ${platform.name} set it to ${platform.persistentPath}, which is the path that survives a redeploy.`
      : "Point it at a volume you have mounted; a container's own filesystem does not survive a redeploy.";

    warnings.push(
      `QA_DATA_DIR is not set, so the database lives at ${dataDirectory}. ` +
        `On a platform with an ephemeral filesystem every question is lost on redeploy. ${remedy}`
    );
  }

  if (!process.env.QA_ROOM_CODE?.trim()) {
    warnings.push(
      "QA_ROOM_CODE is not set, so anyone who finds this URL can post to the board."
    );
  }

  return warnings;
}
