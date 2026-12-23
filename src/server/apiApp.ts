import express, { Request, Response } from 'express';
import QRCode from 'qrcode';
import { generateCode128Svg } from './code128';

const TRACKING_CODE_REGEX = /^[a-zA-Z0-9_-]{4,32}$/;

function sanitizeTrackingCode(raw: string): string | null {
  const trimmed = raw.trim();
  if (!TRACKING_CODE_REGEX.test(trimmed)) {
    return null;
  }
  return trimmed;
}

export function createApiApp() {
  const app = express();
  app.use(express.json({ limit: '512kb' }));

  // 1. Health & Architecture Capabilities API
  app.get('/api/v1/health', (_req: Request, res: Response) => {
    res.json({
      status: 'ok',
      service: 'TanaColis RN5 API',
      corridor: 'Antananarivo -> Toamasina -> RN5 -> Mananara Nord',
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/v1/integrations/capabilities', (_req: Request, res: Response) => {
    res.json({
      corridor: ['Antananarivo', 'Toamasina', 'Soanierana-Ivongo', 'Mananara Nord'],
      modules: {
        qrAndBarcode: { enabled: true, endpoints: ['/api/labels/:code/qrcode.svg', '/api/labels/:code/barcode.svg'] },
        smsGateway: { status: 'ready_for_provider', endpoint: '/api/v1/notifications/dispatch', providers: ['Telma', 'Orange MG', 'Airtel MG'] },
        whatsappBusiness: { status: 'ready_for_provider', endpoint: '/api/v1/notifications/dispatch' },
        mobileMoney: { status: 'ready_for_merchant_key', endpoint: '/api/v1/payments/mobile-money/init', operators: ['mvola', 'orange_money', 'airtel_money'] },
        gpsTelemetry: { status: 'schema_ready', endpoint: '/api/v1/gps/telemetry' },
      },
    });
  });

  // 2. Server-side QR Code SVG Generation
  app.get('/api/labels/:trackingCode/qrcode.svg', async (req: Request, res: Response) => {
    const code = sanitizeTrackingCode(String(req.params.trackingCode || ''));
    if (!code) {
      res.status(400).json({ error: 'Code de suivi invalide.' });
      return;
    }

    const mode = req.query.mode === 'code' ? 'code' : 'url';
    const rawPayload = typeof req.query.payload === 'string' ? req.query.payload.trim() : '';
    const baseUrl = process.env.APP_URL || `${req.protocol}://${req.get('host')}`;
    const payload =
      rawPayload && rawPayload.length <= 1600
        ? rawPayload
        : mode === 'code'
        ? code
        : `${baseUrl}/?track=${encodeURIComponent(code)}`;

    try {
      const svg = await QRCode.toString(payload, {
        type: 'svg',
        margin: 1,
        width: 220,
        color: {
          dark: '#0F172A',
          light: '#FFFFFF',
        },
        errorCorrectionLevel: 'M',
      });
      res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.send(svg);
    } catch {
      res.status(500).json({ error: 'Erreur lors de la génération du QR code.' });
    }
  });

  // 3. Server-side Code128 Barcode SVG Generation
  app.get('/api/labels/:trackingCode/barcode.svg', (req: Request, res: Response) => {
    const code = sanitizeTrackingCode(String(req.params.trackingCode || ''));
    if (!code) {
      res.status(400).json({ error: 'Code de suivi invalide.' });
      return;
    }

    const svg = generateCode128Svg(code, { height: 54, showText: true });
    res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(svg);
  });

  // 4. Extensibility Endpoint: SMS / WhatsApp Notification Dispatch Contract
  app.post('/api/v1/notifications/dispatch', (req: Request, res: Response) => {
    const body = req.body as Record<string, unknown>;
    const trackingCode = sanitizeTrackingCode(String(body?.trackingCode || ''));
    const channel = body?.channel === 'whatsapp' ? 'whatsapp' : 'sms';
    const recipientPhone = typeof body?.recipientPhone === 'string' ? body.recipientPhone.trim().slice(0, 32) : '';
    const statusLabel = typeof body?.statusLabel === 'string' ? body.statusLabel.trim().slice(0, 120) : 'Mise à jour';
    const pickupCode = typeof body?.pickupCode === 'string' ? body.pickupCode.trim().slice(0, 12) : '';

    if (!trackingCode || !recipientPhone) {
      res.status(400).json({ error: 'Paramètres trackingCode et recipientPhone requis.' });
      return;
    }

    const baseUrl = process.env.APP_URL || `${req.protocol}://${req.get('host')}`;
    const trackingUrl = `${baseUrl}/?track=${encodeURIComponent(trackingCode)}`;
    const pickupSuffix = pickupCode ? ` Code retrait confidentiel : ${pickupCode}.` : '';
    const messagePreview = `TanaColis : Votre colis ${trackingCode} est désormais "${statusLabel}".${pickupSuffix} Suivi direct : ${trackingUrl}`;
    const whatsappDeepLink = `https://wa.me/${recipientPhone.replace(/[^0-9]/g, '')}?text=${encodeURIComponent(messagePreview)}`;

    res.status(202).json({
      queued: true,
      channel,
      trackingCode,
      recipientPhone,
      trackingUrl,
      messagePreview,
      whatsappDeepLink: channel === 'whatsapp' ? whatsappDeepLink : undefined,
      providerConfigured: Boolean(process.env.SMS_GATEWAY_KEY || process.env.WHATSAPP_TOKEN),
      createdAt: new Date().toISOString(),
    });
  });

  // 5. Extensibility Endpoint: Mobile Money (MVola / Orange Money / Airtel Money)
  app.post('/api/v1/payments/mobile-money/init', (req: Request, res: Response) => {
    const body = req.body as Record<string, unknown>;
    const trackingCode = sanitizeTrackingCode(String(body?.trackingCode || ''));
    const operator = String(body?.operator || '');
    const amountMGA = Number(body?.amountMGA || 0);
    const payerPhone = typeof body?.payerPhone === 'string' ? body.payerPhone.trim().slice(0, 32) : '';

    if (!trackingCode || !['mvola', 'orange_money', 'airtel_money'].includes(operator) || !(amountMGA > 0) || !payerPhone) {
      res.status(400).json({ error: 'Données de paiement Mobile Money invalides.' });
      return;
    }

    const reference = `MM-${operator.toUpperCase().slice(0, 3)}-${Date.now().toString(36).toUpperCase()}`;
    res.status(202).json({
      reference,
      trackingCode,
      operator,
      amountMGA,
      currency: 'MGA',
      payerPhone,
      status: 'pending_ussd_validation',
      ussdHint: operator === 'mvola' ? '#111*1#' : operator === 'orange_money' ? '#144#' : '#444#',
      merchantConfigured: Boolean(process.env.MVOLA_MERCHANT_KEY || process.env.ORANGE_MONEY_KEY || process.env.AIRTEL_MONEY_KEY),
    });
  });

  app.post('/api/v1/payments/mobile-money/verify', (req: Request, res: Response) => {
    const body = req.body as Record<string, unknown>;
    const trackingCode = sanitizeTrackingCode(String(body?.trackingCode || ''));
    const operator = String(body?.operator || '');
    const reference = typeof body?.reference === 'string' ? body.reference.trim().slice(0, 80) : '';

    if (!trackingCode || !['mvola', 'orange_money', 'airtel_money'].includes(operator) || reference.length < 4) {
      res.status(400).json({ error: 'Référence Mobile Money invalide.' });
      return;
    }

    const merchantConfigured = Boolean(
      process.env.MVOLA_MERCHANT_KEY || process.env.ORANGE_MONEY_KEY || process.env.AIRTEL_MONEY_KEY
    );

    res.json({
      trackingCode,
      operator,
      reference,
      merchantConfigured,
      status: merchantConfigured ? 'pending_provider_check' : 'recorded_manual_verification',
      message: merchantConfigured
        ? 'Connecteur marchand configuré : vérification opérateur initiée.'
        : 'Référence enregistrée localement (les clés API marchands MVola / Orange / Airtel ne sont pas encore configurées sur le serveur).',
      checkedAt: new Date().toISOString(),
    });
  });

  // 6. Extensibility Endpoint: Future Vehicle GPS Box Telemetry
  app.post('/api/v1/gps/telemetry', (req: Request, res: Response) => {
    const body = req.body as Record<string, unknown>;
    const vehicleId = typeof body?.vehicleId === 'string' ? body.vehicleId.trim().slice(0, 64) : '';
    const lat = Number(body?.lat);
    const lng = Number(body?.lng);
    if (!vehicleId || Number.isNaN(lat) || Number.isNaN(lng)) {
      res.status(400).json({ error: 'Identifiant véhicule et coordonnées lat/lng valides requis.' });
      return;
    }
    res.status(202).json({
      accepted: true,
      vehicleId,
      receivedAt: new Date().toISOString(),
    });
  });

  return app;
}
