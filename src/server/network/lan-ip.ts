import dgram from "node:dgram";
import os from "node:os";

const VIRTUAL_ADAPTER = /vethernet|virtualbox|vmware|hyper-v|wsl|docker|loopback|bluetooth|local area connection\*/i;
const CACHE_TTL_MS = 30_000;

let cachedIp: { ip: string | null; at: number } | null = null;

function routeAddress(): Promise<string | null> {
  return new Promise((resolve) => {
    let settled = false;
    const sock = dgram.createSocket("udp4");
    const timer = setTimeout(() => done(null), 400);

    const done = (ip: string | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        sock.close();
      } catch {
        // Ignore socket close races
      }
      resolve(ip);
    };

    sock.on("error", () => done(null));
    try {
      sock.connect(53, "8.8.8.8", () => {
        try {
          done(sock.address().address);
        } catch {
          done(null);
        }
      });
    } catch {
      done(null);
    }
  });
}

function interfaceAddress(): string | null {
  const all = Object.entries(os.networkInterfaces()).flatMap(([name, list]) =>
    (list ?? [])
      .filter((n) => n.family === "IPv4" && !n.internal && !n.address.startsWith("169.254."))
      .map((n) => ({ name, ip: n.address })),
  );
  const real = all.filter((n) => !VIRTUAL_ADAPTER.test(n.name) && !n.ip.startsWith("192.168.137."));
  const pick =
    real.find((n) => /wi-?fi|wlan|wireless/i.test(n.name)) ??
    real.find((n) => /ethernet|eth|en\d/i.test(n.name)) ??
    real[0] ??
    all[0];
  return pick?.ip ?? null;
}

/** Detects the host's primary non-virtual LAN IPv4 address (cached for 30s). */
export async function detectLanIp(): Promise<string | null> {
  if (cachedIp && Date.now() - cachedIp.at < CACHE_TTL_MS) {
    return cachedIp.ip;
  }
  const viaRoute = await routeAddress();
  const validRoute =
    viaRoute && !viaRoute.startsWith("169.254.") && viaRoute !== "0.0.0.0" && viaRoute !== "127.0.0.1"
      ? viaRoute
      : null;
  const ip = validRoute ?? interfaceAddress();
  cachedIp = { ip, at: Date.now() };
  return ip;
}

/** Formats the LAN base URL for tablets/KDS/QR phones given an optional port or Host header. */
export async function getLanBaseUrl(port?: string | number | null): Promise<string | null> {
  const ip = await detectLanIp();
  if (!ip) return null;
  const protocol = process.env.USE_HTTPS === "true" ? "https" : "http";
  const normalizedPort = port !== undefined && port !== null && String(port).trim() !== "" ? `:${String(port).trim()}` : "";
  return `${protocol}://${ip}${normalizedPort}`;
}
