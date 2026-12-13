import type { IncomingMessage, ServerResponse } from 'http';
import { createApiApp } from '../src/server/apiApp';

const app = createApiApp();

export default function handler(req: IncomingMessage, res: ServerResponse) {
  if (req.url) {
    try {
      const parsed = new URL(req.url, 'http://localhost');
      const forwardedPath = parsed.searchParams.get('__path');
      if (forwardedPath !== null) {
        parsed.searchParams.delete('__path');
        const cleanSubpath = forwardedPath.replace(/^\/+/, '');
        const remainingQuery = parsed.searchParams.toString();
        req.url = `/api/${cleanSubpath}${remainingQuery ? `?${remainingQuery}` : ''}`;
      }
    } catch {
      // keep original req.url if parsing fails
    }
  }
  return app(req as Parameters<typeof app>[0], res as Parameters<typeof app>[1]);
}
