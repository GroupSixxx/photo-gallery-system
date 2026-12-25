import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, X, ZoomIn, ZoomOut } from 'lucide-react';
import { cn } from '@/shared/lib/cn';
import { IconButton } from '@/shared/ui';
import type { MediaStatus } from '../api/mediaApi';
import { AuthMediaImage } from './AuthMediaImage';

export interface LightboxItem {
  mediaId: string;
  title: string;
  status?: MediaStatus;
}

export interface MediaLightboxProps {
  items: LightboxItem[];
  currentIndex: number | null;
  shareToken?: string;
  shareAlbumId?: string;
  onClose: () => void;
  onNavigate?: (nextIndex: number) => void;
}

export function MediaLightbox({
  items,
  currentIndex,
  shareToken,
  shareAlbumId,
  onClose,
  onNavigate,
}: MediaLightboxProps): React.JSX.Element | null {
  const [zoomedForIndex, setZoomedForIndex] = useState<number | null>(null);

  const open = currentIndex !== null && items[currentIndex] !== undefined;
  const activeItem = open ? items[currentIndex] : null;
  const zoomed = open && zoomedForIndex === currentIndex;
  const hasPrev = open && currentIndex > 0 && Boolean(onNavigate);
  const hasNext = open && currentIndex < items.length - 1 && Boolean(onNavigate);

  function toggleZoom(): void {
    if (!open || currentIndex === null) return;
    setZoomedForIndex((prev) => (prev === currentIndex ? null : currentIndex));
  }

  useEffect(() => {
    if (!open || currentIndex === null) return;

    const previousOverflow = document.body.style.overflow;
    const previousActive = document.activeElement as HTMLElement | null;
    document.body.style.overflow = 'hidden';

    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      } else if (event.key === 'ArrowLeft' && currentIndex !== null && currentIndex > 0) {
        event.preventDefault();
        onNavigate?.(currentIndex - 1);
      } else if (
        event.key === 'ArrowRight' &&
        currentIndex !== null &&
        currentIndex < items.length - 1
      ) {
        event.preventDefault();
        onNavigate?.(currentIndex + 1);
      }
    }

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = previousOverflow;
      previousActive?.focus();
    };
  }, [currentIndex, items.length, onClose, onNavigate, open]);

  if (!open || !activeItem || typeof document === 'undefined') {
    return null;
  }

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Lightbox preview: ${activeItem.title}`}
      className="fixed inset-0 z-50 flex flex-col bg-[#141d19]/98 text-white"
    >
      <div className="flex items-center justify-between gap-4 border-b border-white/10 px-4 py-4 sm:px-8">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{activeItem.title}</p>
          {items.length > 1 ? (
            <p className="text-xs text-slate-300">
              {currentIndex + 1} of {items.length}
            </p>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1 rounded-full bg-white/10 p-1">
          <IconButton
            label={zoomed ? 'Zoom out' : 'Zoom in'}
            onClick={toggleZoom}
            className="text-white hover:bg-white/10 hover:text-white"
          >
            {zoomed ? (
              <ZoomOut className="h-5 w-5" aria-hidden="true" />
            ) : (
              <ZoomIn className="h-5 w-5" aria-hidden="true" />
            )}
          </IconButton>
          <IconButton
            label="Close lightbox"
            onClick={onClose}
            className="text-white hover:bg-white/10 hover:text-white"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </IconButton>
        </div>
      </div>

      <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-auto p-4 sm:p-8">
        {hasPrev ? (
          <IconButton
            label="Previous image"
            onClick={() => onNavigate?.(currentIndex - 1)}
            className="absolute left-3 top-1/2 z-10 -translate-y-1/2 bg-slate-900/70 text-white hover:bg-slate-800 hover:text-white sm:left-6"
          >
            <ChevronLeft className="h-6 w-6" aria-hidden="true" />
          </IconButton>
        ) : null}

        <div
          className={cn(
            'flex items-center justify-center transition-transform duration-200',
            zoomed ? 'h-auto w-auto scale-125 cursor-zoom-out' : 'h-full max-h-[80vh] w-full max-w-5xl cursor-zoom-in',
          )}
          onClick={toggleZoom}
        >
          <AuthMediaImage
            allowRetry
            mediaId={activeItem.mediaId}
            alt={activeItem.title}
            variant="display"
            status={activeItem.status}
            shareToken={shareToken}
            shareAlbumId={shareAlbumId}
            className="h-full max-h-[80vh] w-full bg-transparent"
            imgClassName="max-h-[80vh] w-auto max-w-full object-contain mx-auto"
          />
        </div>

        {hasNext ? (
          <IconButton
            label="Next image"
            onClick={() => onNavigate?.(currentIndex + 1)}
            className="absolute right-3 top-1/2 z-10 -translate-y-1/2 bg-slate-900/70 text-white hover:bg-slate-800 hover:text-white sm:right-6"
          >
            <ChevronRight className="h-6 w-6" aria-hidden="true" />
          </IconButton>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}
