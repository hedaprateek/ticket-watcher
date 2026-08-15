/**
 * Shared HTTP client for all upstream train data sources.
 *
 * Two things this fixes over a bare axios instance:
 *
 *  1. Corporate TLS interception. On networks that MITM TLS (common in
 *     enterprise setups) every https call fails with
 *     "self-signed certificate in certificate chain". The fix is to trust the
 *     proxy's root CA, NOT to disable verification. Point NODE_EXTRA_CA_CERTS
 *     at the CA .pem, or set TRAINWATCH_CA_FILE and we load it here.
 *
 *  2. Retry policy. axios-retry's default retries idempotent GETs on any
 *     network error, which means a dead endpoint returning 404 still costs us
 *     3 round trips plus exponential backoff. We only retry things that can
 *     plausibly succeed on a second attempt: network blips, 429, and 5xx.
 */

const fs = require('fs');
const https = require('https');
const axios = require('axios');
const axiosRetry = require('axios-retry').default;
const logger = require('../utils/logger');

// ── TLS trust store ───────────────────────────────────────────────────────────
function buildAgent() {
  const caFile = process.env.TRAINWATCH_CA_FILE;
  if (caFile) {
    try {
      const ca = fs.readFileSync(caFile);
      logger.info(`[HTTP] Loaded extra CA from ${caFile}`);
      return new https.Agent({ ca, keepAlive: true });
    } catch (e) {
      logger.error(`[HTTP] Could not read TRAINWATCH_CA_FILE (${caFile}): ${e.message}`);
    }
  }
  return new https.Agent({ keepAlive: true });
}

const BROWSER_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  'Accept': 'application/json, text/html, */*',
  'Accept-Language': 'en-IN,en;q=0.9',
};

const client = axios.create({
  timeout: Number(process.env.HTTP_TIMEOUT_MS) || 12000,
  httpsAgent: buildAgent(),
  headers: BROWSER_HEADERS,
  // Upstreams sometimes answer 200 with an HTML error page; providers validate
  // shape themselves, so we only auto-reject genuine transport/status failures.
  validateStatus: s => s >= 200 && s < 300,
});

axiosRetry(client, {
  retries: Number(process.env.HTTP_RETRIES) || 2,
  retryDelay: axiosRetry.exponentialDelay,
  retryCondition: (err) => {
    const status = err.response?.status;
    // Never retry a definitive client-side answer (404/400/401/403): the
    // endpoint is gone or we're rejected, and retrying only adds latency.
    if (status && status < 500 && status !== 429) return false;
    if (status === 429 || (status && status >= 500)) return true;
    return axiosRetry.isNetworkError(err);
  },
  onRetry: (count, err, cfg) => {
    logger.debug(`[HTTP] retry ${count} → ${cfg.url} (${err.message})`);
  },
});

/**
 * Turns low-level failures into messages that say what to actually do,
 * instead of leaking raw OpenSSL error codes into the UI.
 */
function describeError(err) {
  const code = err.code || '';
  if (code.includes('SELF_SIGNED_CERT') || code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE') {
    return 'TLS verification failed — you appear to be behind a TLS-inspecting proxy. ' +
           'Set NODE_EXTRA_CA_CERTS (or TRAINWATCH_CA_FILE) to your corporate root CA .pem.';
  }
  if (code === 'ENOTFOUND') return `DNS lookup failed for ${err.hostname || 'host'} — source may be discontinued.`;
  if (code === 'ECONNABORTED' || code === 'ETIMEDOUT') return 'Upstream timed out.';
  const status = err.response?.status;
  if (status === 404) return 'Endpoint returned 404 — the upstream API path no longer exists.';
  if (status === 429) return 'Rate limited by upstream.';
  if (status) return `Upstream returned HTTP ${status}.`;
  return err.message;
}

module.exports = { client, describeError, BROWSER_HEADERS };
