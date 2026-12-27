import { Badge, type BadgeVariant } from '@/shared/ui';
import type { MediaStatus } from '../api/mediaApi';

const STATUS_META: Record<MediaStatus, { label: string; variant: BadgeVariant }> = {
  READY: { label: 'Ready', variant: 'success' },
  PROCESSING: { label: 'Processing', variant: 'brand' },
  PENDING: { label: 'Pending', variant: 'warning' },
  FAILED: { label: 'Failed', variant: 'danger' },
};

export function MediaStatusBadge({ status }: { status: MediaStatus }): React.JSX.Element {
  const meta = STATUS_META[status] ?? { label: status, variant: 'neutral' as BadgeVariant };
  return <Badge variant={meta.variant}>{meta.label}</Badge>;
}
