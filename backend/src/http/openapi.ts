import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Router } from 'express';

// Resolves to backend/openapi.yaml from both src/http (tsx) and dist/http (node).
const specPath = fileURLToPath(new URL('../../openapi.yaml', import.meta.url));
const spec = readFileSync(specPath, 'utf8');

export const openApiRouter = Router();

openApiRouter.get('/openapi.yaml', (_req, res) => {
  res.type('application/yaml').send(spec);
});

openApiRouter.get('/docs', (_req, res) => {
  res
    .set('Content-Security-Policy', "default-src 'self'; script-src 'self' https://cdn.redoc.ly 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data: https:; worker-src blob:")
    .type('html')
    .send(`<!doctype html><html><head><meta charset="utf-8"><title>MailFlow API</title>
<meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body><redoc spec-url="/api/openapi.yaml"></redoc>
<script src="https://cdn.redoc.ly/redoc/v2.1.5/bundles/redoc.standalone.js"></script></body></html>`);
});
