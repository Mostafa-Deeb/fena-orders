import express from 'express';
import { pool } from './db/pool.js';
import { errorHandler } from './http/error-handler.js';
import { countriesRouter } from './modules/countries/countries.routes.js';
import { ordersRouter } from './modules/orders/orders.routes.js';
import { productsRouter } from './modules/products/products.routes.js';
import { simulatedBankRouter, webhooksRouter } from './modules/payments/payments.routes.js';

export function createApp() {
  const app = express();
  // Keep the raw bytes as well: webhook signatures are computed over the exact body received.
  app.use(
    express.json({
      verify: (req, _res, buf) => {
        (req as unknown as { rawBody: Buffer }).rawBody = buf;
      },
    }),
  );

  // Liveness/readiness for a load balancer / orchestrator.
  app.get('/health', async (_req, res) => {
    await pool.query('SELECT 1');
    res.json({ ok: true });
  });

  app.use('/api/countries', countriesRouter);
  app.use('/api/products', productsRouter);
  app.use('/api/orders', ordersRouter);
  app.use('/api/webhooks', webhooksRouter);
  app.use('/api/simulated-bank', simulatedBankRouter); // local simulation only

  app.use(errorHandler); // Express 5 forwards async errors here automatically
  return app;
}
