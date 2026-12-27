import {
  AlertTriangle,
  Bell,
  Download,
  Eye,
  FolderOpen,
  HardDrive,
  Images,
  MessageSquare,
  Share2,
} from 'lucide-react';
import { formatBytes } from '@/shared/lib/format';
import { Card, CardContent } from '@/shared/ui';
import type { UserSummaryDto } from '../api/reportingApi';

interface StatTile {
  label: string;
  value: string;
  sublabel?: string;
  icon: React.ComponentType<{ className?: string }>;
  tone: string;
}

export function SummaryStatsGrid({
  summary,
}: {
  summary: UserSummaryDto;
}): React.JSX.Element {
  const tiles: StatTile[] = [
    {
      label: 'Media items',
      value: summary.mediaCount.toLocaleString(),
      icon: Images,
      tone: 'bg-brand-50 text-brand-700',
    },
    {
      label: 'Albums',
      value: summary.albumCount.toLocaleString(),
      icon: FolderOpen,
      tone: 'bg-gallery-blue-light text-gallery-blue',
    },
    {
      label: 'Total storage',
      value: formatBytes(summary.totalStorageBytes),
      sublabel: `${formatBytes(summary.originalStorageBytes)} original · ${formatBytes(summary.variantStorageBytes)} variants`,
      icon: HardDrive,
      tone: 'bg-emerald-50 text-emerald-700',
    },
    {
      label: 'Active shares',
      value: summary.activeShareCount.toLocaleString(),
      icon: Share2,
      tone: 'bg-sky-50 text-sky-700',
    },
    {
      label: 'Comments',
      value: summary.commentCount.toLocaleString(),
      icon: MessageSquare,
      tone: 'bg-gallery-yellow-light text-amber-800',
    },
    {
      label: 'Failed processing',
      value: summary.failedProcessingCount.toLocaleString(),
      icon: AlertTriangle,
      tone:
        summary.failedProcessingCount > 0
          ? 'bg-rose-50 text-rose-700'
          : 'bg-slate-100 text-slate-600',
    },
    {
      label: 'Views',
      value: ((summary.mediaViewCount ?? 0) + (summary.albumViewCount ?? 0)).toLocaleString(),
      sublabel: `${(summary.mediaViewCount ?? 0).toLocaleString()} photos · ${(summary.albumViewCount ?? 0).toLocaleString()} albums`,
      icon: Eye,
      tone: 'bg-gallery-blue-light text-gallery-blue',
    },
    {
      label: 'Downloads',
      value: (summary.mediaDownloadCount ?? 0).toLocaleString(),
      icon: Download,
      tone: 'bg-brand-50 text-brand-700',
    },
    {
      label: 'Notifications sent',
      value: summary.notificationSentCount.toLocaleString(),
      sublabel:
        summary.notificationFailCount > 0
          ? `${summary.notificationFailCount} failed`
          : undefined,
      icon: Bell,
      tone: 'bg-amber-50 text-amber-700',
    },
  ];

  return (
    <section aria-label="Account summary metrics">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {tiles.map((tile) => {
          const Icon = tile.icon;
          return (
            <Card key={tile.label}>
              <CardContent className="flex items-start gap-4 p-6">
                <span
                  className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl ${tile.tone}`}
                >
                  <Icon className="h-5 w-5" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
                    {tile.label}
                  </p>
                  <p className="mt-1 text-3xl font-semibold tracking-tight text-slate-900">{tile.value}</p>
                  {tile.sublabel ? (
                    <p className="mt-1 text-xs text-slate-500">{tile.sublabel}</p>
                  ) : null}
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>
    </section>
  );
}
