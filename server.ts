import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { initDatabase } from './server/db.ts';
import { authRouter } from './server/routes/authRoutes.ts';
import { adminRouter } from './server/routes/adminRoutes.ts';
import { oemRouter } from './server/routes/oemRoutes.ts';
import { documentRouter } from './server/routes/documentRoutes.ts';
import { tenderRouter } from './server/routes/tenderRoutes.ts';
import { analyticsRouter } from './server/routes/dashboardAndReportsRoutes.ts';

initDatabase();

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '5mb' }));

// Health check
app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', service: 'Soni Group GeM Tender Suite' });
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

async function startServer() {
  const PORT = Number(process.env.PORT || 3000);
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Soni Group GeM Tender System running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
