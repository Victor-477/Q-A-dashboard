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
 */

/**
 * True when the process is running on a hosting platform rather than a
 * teacher's machine. `QA_CLOUD` is the explicit switch; the rest are markers
 * the common platforms set themselves, so a plain `fly deploy` needs no extra
 * configuration.
 */
export function isCloudMode() {
  const explicit = (process.env.QA_CLOUD ?? "").trim().toLowerCase();
  if (explicit === "true" || explicit === "1") {
    return true;
  }
  if (explicit === "false" || explicit === "0") {
    return false;
  }

  return Boolean(
    process.env.FLY_APP_NAME ||
      process.env.RENDER ||
      process.env.RAILWAY_ENVIRONMENT ||
      process.env.KUBERNETES_SERVICE_HOST
  );
}

/** Human-readable name of the detected platform, for the startup banner. */
export function platformName() {
  if (process.env.FLY_APP_NAME) return `Fly.io (${process.env.FLY_APP_NAME})`;
  if (process.env.RENDER) return "Render";
  if (process.env.RAILWAY_ENVIRONMENT) return "Railway";
  if (process.env.KUBERNETES_SERVICE_HOST) return "Kubernetes";
  return "generic";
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

  if (!process.env.TEACHER_PASSWORDS?.trim()) {
    warnings.push(
      "TEACHER_PASSWORDS is not set. A password was generated and stored in the " +
        "database. If the data directory is not on a persistent volume it will " +
        "change on every deploy. Set it as a secret instead."
    );
  }

  if (!process.env.QA_DATA_DIR?.trim()) {
    warnings.push(
      `QA_DATA_DIR is not set, so the database lives at ${dataDirectory}. On a ` +
        "platform with an ephemeral filesystem every question is lost on redeploy. " +
        "Point it at a mounted volume."
    );
  }

  if (!process.env.QA_ROOM_CODE?.trim()) {
    warnings.push(
      "QA_ROOM_CODE is not set, so anyone who finds this URL can post to the board."
    );
  }

  return warnings;
}
