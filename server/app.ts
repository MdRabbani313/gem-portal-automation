import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import { initDatabase } from './db.ts';
import { ensureEnvAdminBootstrapped } from './seed.ts';
import { authRouter } from './routes/authRoutes.ts';
import { adminRouter } from './routes/adminRoutes.ts';
import { oemRouter } from './routes/oemRoutes.ts';
import { documentRouter } from './routes/documentRoutes.ts';
import { tenderRouter } from './routes/tenderRoutes.ts';
import { analyticsRouter } from './routes/dashboardAndReportsRoutes.ts';

let initializedOnce = false;

export function ensureAppInitialized(): void {
  if (!initializedOnce) {
    initDatabase();
    ensureEnvAdminBootstrapped();
    initializedOnce = true;
  }
}

export function createApp() {
  ensureAppInitialized();

  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '4mb' }));

  // Health check
  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'Soni Group GeM Tender Suite',
      runtime: process.env.VERCEL ? 'vercel' : 'node',
    });
  });

  // API Routes
  app.use('/api/auth', authRouter);
  app.use('/api/oems', oemRouter);
  app.use('/api/documents', documentRouter);
  app.use('/api/tenders', tenderRouter);
  app.use('/api', adminRouter);
  app.use('/api', analyticsRouter);

  // API 404 handler
  app.use('/api/*', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Global JSON error handler for API requests
  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    if (req.path.startsWith('/api')) {
      const message = err instanceof Error ? err.message : 'Unexpected server error.';
      res.status(500).json({ error: message });
      return;
    }
    next(err);
  });

  return app;
}
