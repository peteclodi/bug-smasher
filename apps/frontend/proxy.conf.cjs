const fs = require('node:fs');
const path = require('node:path');

function readDefaultBackendPort() {
  try {
    const raw = fs.readFileSync(path.resolve(__dirname, '../../ports.json'), 'utf8');
    const parsed = JSON.parse(raw);
    const port = parsed?.apps?.backend?.port;
    if (Number.isInteger(port)) {
      return String(port);
    }
  } catch {
    // Fall back to standard backend port if ports.json is unavailable.
  }
  return '5000';
}

const bePort = process.env.BE_PORT?.trim() || readDefaultBackendPort();
const protocol = process.env.BE_HTTPS === 'true' ? 'https' : 'http';
const target = `${protocol}://127.0.0.1:${bePort}`;

module.exports = {
  '/api': {
    target,
    secure: false,
    changeOrigin: false,
  },
  '/mcp': {
    target,
    secure: false,
    changeOrigin: false,
  },
  '/healthz': {
    target,
    secure: false,
    changeOrigin: false,
  },
  '/readyz': {
    target,
    secure: false,
    changeOrigin: false,
  },
};
