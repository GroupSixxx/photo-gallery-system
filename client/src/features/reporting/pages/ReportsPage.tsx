import { useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { formatDateTime } from '@/shared/lib/format';
import { getErrorMessage } from '@/shared/types/api';
import { Button, ErrorState, PageHeader, Skeleton } from '@/shared/ui';
import { reportingApi, reportingQueryKeys } from '../api/reportingApi';
import { ActivitySection } from '../components/ActivitySection';
import { StorageCharts } from '../components/StorageCharts';
import { SummaryStatsGrid } from '../components/SummaryStatsGrid';

export function ReportsPage(): React.JSX.Element {
  const queryClient = useQueryClient();

  const summaryQuery = useQuery({
    queryKey: reportingQueryKeys.summary(),
    queryFn: () => reportingApi.getSummary(),
  });

  const storageQuery = useQuery({
    queryKey: reportingQueryKeys.storage(),
    queryFn: () => reportingApi.getStorage(),
  });

  const isRefreshing = summaryQuery.isFetching || storageQuery.isFetching;

  function handleRefresh(): void {
    void queryClient.invalidateQueries({ queryKey: reportingQueryKeys.all });
  }

  return (
    <div className="space-y-6">
      <PageHeader
        className="gallery-intro rounded-[2rem] border border-brand-100 p-6 sm:p-8"
        title="Reports"
        description={
          summaryQuery.data?.updatedAt
            ? `Your gallery metrics and storage usage. Last updated ${formatDateTime(summaryQuery.data.updatedAt)}.`
            : 'Your gallery metrics, storage usage, and daily activity.'
        }
        actions={
          <Button
            variant="outline"
            size="sm"
            onClick={handleRefresh}
            loading={isRefreshing}
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Refresh
          </Button>
        }
      />

      {summaryQuery.isLoading ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, index) => (
            <Skeleton key={index} className="h-28 w-full rounded-xl" />
          ))}
        </div>
      ) : summaryQuery.isError ? (
        <ErrorState
          title="Unable to load summary metrics"
          message={getErrorMessage(summaryQuery.error)}
          onRetry={() => void summaryQuery.refetch()}
        />
      ) : summaryQuery.data ? (
        <SummaryStatsGrid summary={summaryQuery.data} />
      ) : null}

      {storageQuery.isLoading ? (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <Skeleton className="h-80 w-full rounded-xl" />
          <Skeleton className="h-80 w-full rounded-xl" />
        </div>
      ) : storageQuery.isError ? (
        <ErrorState
          title="Unable to load storage breakdown"
          message={getErrorMessage(storageQuery.error)}
          onRetry={() => void storageQuery.refetch()}
        />
      ) : storageQuery.data ? (
        <StorageCharts storage={storageQuery.data} />
      ) : null}

      <ActivitySection />
    </div>
  );
}
