import QRCode from 'qrcode';
import { generateCode128Svg } from './code128';

export function svgToDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export function generateBarcodeSvgDataUrl(
  trackingCode: string,
  options?: { height?: number; showText?: boolean }
): string {
  const svg = generateCode128Svg(trackingCode, options);
  return svgToDataUrl(svg);
}

export async function generateQrSvgString(payload: string): Promise<string> {
  return QRCode.toString(payload, {
    type: 'svg',
    margin: 1,
    width: 220,
    color: {
      dark: '#0F172A',
      light: '#FFFFFF',
    },
    errorCorrectionLevel: 'M',
  });
}

export async function generateQrSvgDataUrl(payload: string): Promise<string> {
  const svg = await generateQrSvgString(payload);
  return svgToDataUrl(svg);
}

export async function generateQrPngDataUrl(payload: string): Promise<string> {
  return QRCode.toDataURL(payload, {
    width: 340,
    margin: 1,
    color: {
      dark: '#0F172A',
      light: '#FFFFFF',
    },
    errorCorrectionLevel: 'M',
  });
}

export async function svgTextToPngDataUrl(
  svgText: string,
  scale = 2
): Promise<{ dataUrl: string; aspect: number } | null> {
  try {
    const svgBlob = new Blob([svgText], { type: 'image/svg+xml;charset=utf-8' });
    const objUrl = URL.createObjectURL(svgBlob);

    return await new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        const natW = img.naturalWidth || 300;
        const natH = img.naturalHeight || 100;
        const canvas = document.createElement('canvas');
        canvas.width = natW * scale;
        canvas.height = natH * scale;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(objUrl);
          resolve(null);
          return;
        }
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL('image/png');
        URL.revokeObjectURL(objUrl);
        resolve({ dataUrl, aspect: natW / natH });
      };
      img.onerror = () => {
        URL.revokeObjectURL(objUrl);
        resolve(null);
      };
      img.src = objUrl;
    });
  } catch {
    return null;
  }
}
