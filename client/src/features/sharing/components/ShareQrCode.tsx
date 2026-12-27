import { useRef } from 'react';
import { QRCodeCanvas } from 'qrcode.react';
import { Download } from 'lucide-react';
import { Button } from '@/shared/ui';

export interface ShareQrCodeProps {
  url: string;
  label?: string;
  downloadFilename?: string;
}

/**
 * Renders a scannable QR code purely client-side (no external QR API calls).
 */
export function ShareQrCode({
  url,
  label = 'Share link QR code',
  downloadFilename = 'photo-gallery-share-qr.png',
}: ShareQrCodeProps): React.JSX.Element {
  const containerRef = useRef<HTMLDivElement>(null);

  function handleDownload(): void {
    const canvas = containerRef.current?.querySelector('canvas');
    if (!canvas) return;
    const dataUrl = canvas.toDataURL('image/png');
    const link = document.createElement('a');
    link.href = dataUrl;
    link.download = downloadFilename;
    link.click();
  }

  return (
    <div className="flex flex-col items-center gap-3 rounded-2xl border border-gallery-border bg-slate-50 p-4">
      <div
        ref={containerRef}
        className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm"
      >
        <QRCodeCanvas
          value={url}
          size={168}
          level="M"
          includeMargin
          role="img"
          aria-label={label}
        />
      </div>
      <p className="text-center text-xs text-slate-600">
        Scan to open this share link on another device.
      </p>
      <Button type="button" variant="outline" size="sm" onClick={handleDownload}>
        <Download className="h-3.5 w-3.5" aria-hidden="true" />
        Download QR (PNG)
      </Button>
    </div>
  );
}
