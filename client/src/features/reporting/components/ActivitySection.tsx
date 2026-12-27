import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Activity } from 'lucide-react';
import { getErrorMessage } from '@/shared/types/api';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  ErrorState,
  FormField,
  Input,
  Pagination,
  Skeleton,
} from '@/shared/ui';
import { reportingApi, reportingQueryKeys } from '../api/reportingApi';
import { chartTheme } from './chartTheme';

const PAGE_SIZE = 30;

export function ActivitySection(): React.JSX.Element {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);

  const params = {
    from: from || undefined,
    to: to || undefined,
    page,
    limit: PAGE_SIZE,
  };

  const activityQuery = useQuery({
    queryKey: reportingQueryKeys.activity(params),
    queryFn: () => reportingApi.getActivity(params),
  });

  const rows = useMemo(
    () => activityQuery.data?.data ?? [],
    [activityQuery.data?.data],
  );
  const totalPages = activityQuery.data?.meta.totalPages ?? 0;

  const dailyTotals = useMemo(() => {
    const map = new Map<string, number>();
    for (const row of rows) {
      map.set(row.date, (map.get(row.date) ?? 0) + row.count);
    }
    return Array.from(map.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, count]) => ({ date, count }));
  }, [rows]);

  function handleResetFilters(): void {
    setFrom('');
    setTo('');
    setPage(1);
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div>
            <CardTitle className="text-base">Daily activity</CardTitle>
            <CardDescription>UTC date buckets for events on your account.</CardDescription>
          </div>

          <div className="flex flex-wrap items-end gap-3">
            <FormField label="From (UTC)" htmlFor="activity-from">
              <Input
                id="activity-from"
                type="date"
                value={from}
                max={to || undefined}
                onChange={(event) => {
                  setFrom(event.target.value);
                  setPage(1);
                }}
              />
            </FormField>
            <FormField label="To (UTC)" htmlFor="activity-to">
              <Input
                id="activity-to"
                type="date"
                value={to}
                min={from || undefined}
                onChange={(event) => {
                  setTo(event.target.value);
                  setPage(1);
                }}
              />
            </FormField>
            {from || to ? (
              <Button variant="outline" size="sm" onClick={handleResetFilters}>
                Clear dates
              </Button>
            ) : null}
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-6">
        {activityQuery.isLoading ? (
          <div className="space-y-3">
            <Skeleton className="h-56 w-full" />
            <Skeleton className="h-32 w-full" />
          </div>
        ) : activityQuery.isError ? (
          <ErrorState
            title="Unable to load activity"
            message={getErrorMessage(activityQuery.error)}
            onRetry={() => void activityQuery.refetch()}
          />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={<Activity className="h-6 w-6" aria-hidden="true" />}
            title="No activity recorded"
            description={
              from || to
                ? 'No events matched the selected date range.'
                : 'Uploads, albums, comments, and shares will appear here once events are processed.'
            }
          />
        ) : (
          <>
            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={dailyTotals} margin={{ top: 8, right: 16, left: 0, bottom: 8 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={chartTheme.grid} />
                  <XAxis dataKey="date" tick={{ fontSize: 12, fill: chartTheme.text }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: chartTheme.text }} />
                  <Tooltip contentStyle={chartTheme.tooltip} />
                  <Bar dataKey="count" name="Events" fill={chartTheme.green} radius={[10, 10, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>

            <div className="overflow-x-auto rounded-2xl border border-gallery-border">
              <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
                <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-500">
                  <tr>
                    <th scope="col" className="px-4 py-3">
                      Date (UTC)
                    </th>
                    <th scope="col" className="px-4 py-3">
                      Category
                    </th>
                    <th scope="col" className="px-4 py-3 text-right">
                      Count
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {rows.map((row) => (
                    <tr key={`${row.date}-${row.category}`}>
                      <td className="whitespace-nowrap px-4 py-2.5 font-mono text-xs text-slate-700">
                        {row.date}
                      </td>
                      <td className="px-4 py-2.5 text-slate-800">
                        {row.category.replace(/_/g, ' ')}
                      </td>
                      <td className="px-4 py-2.5 text-right font-medium text-slate-900">
                        {row.count}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <Pagination page={page} totalPages={totalPages} onPageChange={setPage} />
          </>
        )}
      </CardContent>
    </Card>
  );
}
