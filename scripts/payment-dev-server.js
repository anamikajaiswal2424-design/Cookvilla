import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadEnv } from 'vite';

// Only payment APIs run here; the store's other development routes are unchanged.
export function paymentApiPlugin() {
  const attach = (server) => {
    const root = server.config.root;
    const env = loadEnv(server.config.mode, server.config.envDir, ['PAYMENT_', 'PAYTM_', 'PHONEPE_', 'MONGODB_', 'META_']);
    for (const [name, value] of Object.entries(env)) if (process.env[name] === undefined) process.env[name] = value;
    const handlers = new Set(['/api/initiate-payment', '/api/verify-payment']);
    server.middlewares.use(async (req, res, next) => {
      const path = new URL(req.url, 'http://localhost').pathname;
      if (!handlers.has(path)) return next();
      res.status = (code) => { res.statusCode = code; return res; };
      res.json = (data) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(data)); };
      try {
        const chunks = []; let size = 0;
        for await (const chunk of req) {
          size += chunk.length;
          if (size > 32768) return res.status(413).json({ success: false, error: 'Request too large' });
          chunks.push(chunk);
        }
        const raw = Buffer.concat(chunks).toString('utf8');
        req.body = raw ? JSON.parse(raw) : {};
        const handler = await import(pathToFileURL(resolve(root, `${path.slice(1)}.js`)).href);
        await handler.default(req, res);
      } catch (error) {
        if (!res.writableEnded) res.status(error instanceof SyntaxError ? 400 : 500).json({ success: false, error: error instanceof SyntaxError ? 'Invalid JSON body' : 'Payment service unavailable' });
      }
    });
  };
  return { name: 'payment-api', configureServer: attach, configurePreviewServer: attach };
}
