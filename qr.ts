/**
 * The QR code a teacher puts on the projector.
 *
 * Generated here rather than by a script on the page, because a classroom is
 * exactly the place where there is no internet to fetch one from: the whole
 * point of the LAN mode is that it works on a school network with the wider
 * world unreachable. It is also why the code is rendered on the server and sent
 * as an SVG — the student bundle gains nothing, which matters on school Wi-Fi
 * (trap 23 is the same argument applied to hardening).
 */

import QRCode from "qrcode";
import { networkInterfaces } from "os";

/** A reachable address for the board, with enough context to choose between them. */
export interface StudentAddress {
  /** Index the browser passes back to ask for this one's QR. */
  index: number;
  url: string;
  /** The host alone, for a compact label in the UI. */
  host: string;
  /** The adapter it belongs to, so a teacher can recognise their own network. */
  label: string;
  /**
   * Why this address is being offered, so a classroom address can be told apart
   * from a virtual adapter instead of scanning a QR that never loads.
   */
  kind: "public" | "lan" | "virtual" | "local";
}

/**
 * Adapters that answer only on this machine.
 *
 * This matters more than it looks. `networkInterfaces()` reports every
 * non-internal IPv4 address, and on a Windows machine with Hyper-V, WSL, Docker
 * or VirtualBox installed that includes virtual switches. They are perfectly
 * real addresses that no phone can reach, so a QR built from one is correct,
 * scannable, and dead — the worst failure available, because it looks like the
 * feature works.
 *
 * The adapter *name* is the reliable signal; the address is not. On the machine
 * this was written on, the real Wi-Fi sat on 172.25.10.39 while two virtual
 * switches held 172.23.48.1 and 172.21.80.1 — all three in the same private
 * block, so any rule based on the address alone picks wrong.
 */
const VIRTUAL_ADAPTER = /vethernet|virtualbox|vmware|hyper-?v|wsl|docker|vmnet|loopback|tailscale|zerotier|tap-|tun-/i;

interface Candidate {
  address: string;
  label: string;
  kind: StudentAddress["kind"];
  order: number;
}

/**
 * Every IPv4 address this machine answers on, best first.
 *
 * Virtual adapters are not hidden, only ranked last and labelled: on a machine
 * where the only address is a virtual one, hiding them would leave the teacher
 * with no QR at all and no explanation. Naming them lets the teacher pick,
 * which they can do correctly — they know which network the class is on.
 */
function candidates(): Candidate[] {
  const found: Candidate[] = [];

  for (const [name, entries] of Object.entries(networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.family !== "IPv4" || entry.internal) {
        continue;
      }

      const virtual = VIRTUAL_ADAPTER.test(name);
      // A host that owns the .1 of its subnet is usually the gateway of a
      // virtual switch rather than a device that was handed an address. It is a
      // weaker signal than the adapter name, so it only breaks ties.
      const gatewayish = entry.address.endsWith(".1");

      found.push({
        address: entry.address,
        label: name,
        kind: virtual ? "virtual" : "lan",
        order: (virtual ? 10 : 0) + (gatewayish ? 2 : 0) + (entry.address.startsWith("192.168.") ? 0 : 1)
      });
    }
  }

  return found.sort((a, b) => a.order - b.order || a.address.localeCompare(b.address));
}

/**
 * Every address a student could open, best first.
 *
 * In cloud mode there is exactly one answer and the request carries it: the
 * teacher is browsing the same public origin the students will, and `trust
 * proxy` is on there, so the forwarded host is the real one. On a LAN the
 * request host is useless — a teacher working on `localhost` would hand out a
 * QR for the phone's own loopback — so the machine's own addresses are used.
 */
export function studentAddresses(options: {
  cloud: boolean;
  forwardedProto: string | undefined;
  host: string | undefined;
  port: number;
  secure: boolean;
  /** Appended as ?code= so a scan lands in the right room, not just on the board. */
  code: string;
}): StudentAddress[] {
  const query = options.code ? `?code=${encodeURIComponent(options.code)}` : "";

  if (options.cloud && options.host) {
    const scheme = options.forwardedProto?.split(",")[0]?.trim() || "https";
    return [
      {
        index: 0,
        url: `${scheme}://${options.host}/student${query}`,
        host: options.host,
        label: "public",
        kind: "public"
      }
    ];
  }

  const scheme = options.secure ? "https" : "http";
  const addresses: StudentAddress[] = candidates().map((entry, index) => ({
    index,
    url: `${scheme}://${entry.address}:${options.port}/student${query}`,
    host: `${entry.address}:${options.port}`,
    label: entry.label,
    kind: entry.kind
  }));

  // A machine with no network at all still gets something that works for a
  // browser on the same computer, which is the case when trying the board out.
  if (addresses.length === 0) {
    addresses.push({
      index: 0,
      url: `${scheme}://localhost:${options.port}/student${query}`,
      host: `localhost:${options.port}`,
      label: "localhost",
      kind: "local"
    });
  }

  return addresses;
}

/**
 * Renders a URL as an SVG QR code.
 *
 * Error correction is M rather than the default L: a projected code is read at
 * an angle, from the back of a room, often over someone's head, and the extra
 * redundancy costs a few hundred bytes. The quiet zone is kept — a QR without
 * its margin fails to scan against a dark slide.
 */
export function renderQrSvg(url: string): Promise<string> {
  return QRCode.toString(url, {
    type: "svg",
    errorCorrectionLevel: "M",
    margin: 2,
    width: 320
  });
}
