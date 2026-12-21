import { connect, type PeerCertificate } from 'node:tls';
import { expect, test } from '@playwright/test';
import { assessCertificateExpiry, MIN_DAYS_LEFT } from './certificate-expiry.ts';

// The edge certificate (Cloudflare Universal SSL) renews by itself about 30 days before it
// expires. It passes when at least MIN_DAYS_LEFT (14) days remain and fails when strictly fewer
// than 14 days remain, so somebody can act before visitors get a certificate error. The daily E2E
// live run makes this a red check.
const site = new URL(process.env.PRODUCTION_URL ?? 'https://pickyour.ai');

function peerCertificate(host: string, port: number): Promise<PeerCertificate> {
  return new Promise((resolve, reject) => {
    const socket = connect({ host, port, servername: host, timeout: 15_000 }, () => {
      const cert = socket.getPeerCertificate();
      socket.end();
      resolve(cert);
    });
    socket.on('timeout', () => {
      socket.destroy();
      reject(new Error(`TLS connection to ${host}:${port} timed out`));
    });
    socket.on('error', reject);
  });
}

test('the TLS certificate is valid for the host with at least 14 days remaining', async () => {
  const info = test.info();
  // One network check is enough; the browser projects do not change the result.
  test.skip(info.project.name !== 'desktop-1440', 'certificate check runs once');
  test.skip(site.protocol !== 'https:', 'PRODUCTION_URL is not https');

  const port = site.port ? Number(site.port) : 443;
  // connect() verifies the chain and the host name by default, so an invalid certificate
  // fails here with the TLS error.
  const cert = await peerCertificate(site.hostname, port);

  const { validTo, daysLeft } = assessCertificateExpiry(cert.valid_to);
  info.annotations.push({
    type: 'certificate',
    description: `${site.hostname} expires ${validTo.toISOString()} (${daysLeft} days left)`,
  });
  expect(
    daysLeft,
    `certificate for ${site.hostname} expires ${validTo.toISOString()} (fewer than ${MIN_DAYS_LEFT} days left); automatic renewal may have stopped`,
  ).toBeGreaterThanOrEqual(MIN_DAYS_LEFT);
});
