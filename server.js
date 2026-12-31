'use strict';

require('dotenv').config();
const path = require('node:path');
const express = require('express');
const { createKitchen } = require('./src/kitchen');
const { parseBaseline } = require('./src/baseline');
const { createStepFunClient, StepFunError } = require('./src/stepfun');

function validateMessage(value) {
  if (typeof value !== 'string' || !value.trim()) return 'Please enter an order message.';
  if (value.trim().length > 4000) return 'Order message must be 4,000 characters or fewer.';
  return null;
}

function createApp({ kitchen = createKitchen(), stepfun = createStepFunClient() } = {}) {
  const app = express();
  const previews = new Map();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'X-Frame-Options': 'DENY',
      'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
    });
    next();
  });
  app.use(express.json({ limit: '32kb' }));
  app.use(express.static(path.join(__dirname, 'public'), { maxAge: '1h', etag: true }));

  app.get('/api/health', (req, res) => res.json({ ok: true, service: 'bakpao-ops-agent' }));
  app.get('/api/config', (req, res) => res.json({ stepfun_configured: stepfun.isConfigured, model: stepfun.model }));
  app.get('/api/state', (req, res) => res.json(kitchen.snapshot()));

  app.post('/api/reset', (req, res) => {
    kitchen.reset();
    previews.clear();
    res.json({ message: 'Kitchen state reset.', state: kitchen.snapshot() });
  });

  app.post('/api/process-order', async (req, res) => {
    const messageError = validateMessage(req.body?.message);
    if (messageError) return res.status(400).json({ error: { message: messageError, code: 'VALIDATION_ERROR' } });

    const message = req.body.message.trim();
    const state = kitchen.snapshot();
    const baseline = parseBaseline(message, state);
    if (req.body.simulateError === true) {
      return res.status(502).json({
        error: { message: 'Simulated Step 5 API error. Kitchen state is unchanged; retry when ready.', code: 'SIMULATED_API_ERROR' },
        baseline
      });
    }

    try {
      const decision = await stepfun.processOrder(message, kitchen.context());
      const previewId = kitchen.makePreviewId();
      previews.set(previewId, { plan: { ...decision, state_revision: state.revision }, revision: state.revision });
      if (previews.size > 20) previews.delete(previews.keys().next().value);
      return res.json({ preview_id: previewId, baseline, decision, kitchen_state: kitchen.snapshot() });
    } catch (error) {
      const known = error instanceof StepFunError;
      return res.status(known ? error.status : 500).json({
        error: {
          message: known ? error.message : 'Unexpected server error. Kitchen state is unchanged.',
          code: known ? error.code : 'INTERNAL_ERROR'
        },
        baseline
      });
    }
  });

  app.post('/api/confirm-order', (req, res) => {
    const previewId = req.body?.preview_id;
    if (typeof previewId !== 'string' || !previews.has(previewId)) {
      return res.status(404).json({ error: { message: 'Preview not found or already applied. Process the order again.', code: 'PREVIEW_NOT_FOUND' } });
    }
    const preview = previews.get(previewId);
    try {
      const result = kitchen.confirm(preview.plan);
      previews.clear();
      return res.json({ message: 'Order applied to kitchen.', ...result });
    } catch (error) {
      const conflict = /stock|changed|Escalated/i.test(error.message);
      return res.status(conflict ? 409 : 400).json({ error: { message: error.message, code: conflict ? 'STATE_CONFLICT' : 'INVALID_ORDER' } });
    }
  });

  app.post('/api/ops-advisor', async (req, res) => {
    if (req.body?.simulateError === true) {
      return res.status(502).json({ error: { message: 'Simulated Ops Advisor API error. Please retry.', code: 'SIMULATED_API_ERROR' } });
    }
    try {
      const advice = await stepfun.opsAdvisor(kitchen.context());
      res.json({ advice, kitchen_state: kitchen.snapshot() });
    } catch (error) {
      const known = error instanceof StepFunError;
      res.status(known ? error.status : 500).json({
        error: { message: known ? error.message : 'Unexpected Ops Advisor error.', code: known ? error.code : 'INTERNAL_ERROR' }
      });
    }
  });

  app.use((req, res) => res.status(404).json({ error: { message: 'Endpoint not found.', code: 'NOT_FOUND' } }));
  app.use((error, req, res, next) => {
    if (error.type === 'entity.parse.failed') return res.status(400).json({ error: { message: 'Request body must be valid JSON.', code: 'INVALID_JSON' } });
    if (error.type === 'entity.too.large') return res.status(413).json({ error: { message: 'Request body is too large.', code: 'PAYLOAD_TOO_LARGE' } });
    console.error('Request failed:', error.type || 'unknown');
    res.status(500).json({ error: { message: 'Internal server error.', code: 'INTERNAL_ERROR' } });
  });
  return app;
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  const app = createApp();
  app.listen(port, () => console.log(`Bakpao Ops Agent running at http://localhost:${port}`));
}

module.exports = { createApp, validateMessage };
