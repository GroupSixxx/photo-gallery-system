import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/shared/auth';
import { sharingApi, sharingQueryKeys, type SharePermission, type ShareResourceType } from '../api/sharingApi';

export function useSharedCommentDisplay(
  resourceType: ShareResourceType,
  resourceId: string | undefined,
  permission: SharePermission | undefined,
  isOwner: boolean,
): boolean {
  const { isAuthenticated } = useAuth();
  const params = { resourceType, resourceId, status: 'active' as const, pageSize: 100 };
  const shares = useQuery({
    queryKey: sharingQueryKeys.incoming(params),
    queryFn: () => sharingApi.listIncoming(params),
    enabled: Boolean(isAuthenticated && resourceId && !isOwner && (!permission || permission === 'VIEW')),
  });

  if (isOwner || permission === 'COMMENT' || permission === 'EDIT') return true;
  return Boolean(shares.data?.data.some((share) =>
    share.resourceId === resourceId && share.resourceType === resourceType &&
    share.status === 'active' && (share.permission === 'COMMENT' || share.permission === 'EDIT'),
  ));
}
