import tls from 'node:tls';

export type TlsProbe = (host: string, port: number) => Promise<{ validTo: string; issuer: string } | null>;

export interface TlsStatus {
  validTo: string | null;
  daysRemaining: number | null;
  issuer: string | null;
  status: 'ok' | 'expiring' | 'expired' | 'unreachable';
}

const EXPIRING_DAYS = 14;
const DAY_MS = 86_400_000;

/** Connects with node:tls and reads the peer certificate. Never rejects: null = unreachable. */
export const defaultTlsProbe: TlsProbe = (host, port) =>
  new Promise((resolve) => {
    let done = false;
    const finish = (v: { validTo: string; issuer: string } | null) => {
      if (done) return;
      done = true;
      resolve(v);
    };
    // rejectUnauthorized:false so an expired/untrusted certificate is still reported, not hidden.
    const socket = tls.connect({ host, port, servername: host, rejectUnauthorized: false, timeout: 5000 }, () => {
      const cert = socket.getPeerCertificate();
      socket.end();
      if (!cert || !cert.valid_to) return finish(null);
      const issuer = (Array.isArray(cert.issuer?.O) ? cert.issuer.O[0] : cert.issuer?.O) ?? cert.issuer?.CN ?? 'unknown';
      finish({ validTo: new Date(cert.valid_to).toISOString(), issuer: String(issuer) });
    });
    socket.on('timeout', () => {
      socket.destroy();
      finish(null);
    });
    socket.on('error', () => finish(null));
  });

export async function checkTls(
  host: string,
  port: number,
  opts: { probe: TlsProbe; now: Date },
): Promise<TlsStatus> {
  let r: { validTo: string; issuer: string } | null = null;
  try {
    r = await opts.probe(host, port);
  } catch {
    r = null;
  }
  if (!r) return { validTo: null, daysRemaining: null, issuer: null, status: 'unreachable' };
  const end = new Date(r.validTo).getTime();
  if (Number.isNaN(end)) return { validTo: null, daysRemaining: null, issuer: r.issuer, status: 'unreachable' };
  const diff = end - opts.now.getTime();
  const daysRemaining = Math.floor(diff / DAY_MS);
  const status = diff <= 0 ? 'expired' : daysRemaining < EXPIRING_DAYS ? 'expiring' : 'ok';
  return { validTo: new Date(end).toISOString(), daysRemaining, issuer: r.issuer, status };
}
