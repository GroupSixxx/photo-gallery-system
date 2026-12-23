import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { formatBytes } from '@/shared/lib/format';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/shared/ui';
import type { StorageBreakdownDto } from '../api/reportingApi';

const CHART_COLORS = ['#2563eb', '#059669', '#d97706', '#7c3aed', '#dc2626', '#475569'];

export function StorageCharts({
  storage,
}: {
  storage: StorageBreakdownDto;
}): React.JSX.Element {
  const mimeData = storage.byMimeType.map((entry) => ({
    label: entry.mimeType.replace('image/', '').toUpperCase(),
    bytes: entry.originalStorageBytes,
    count: entry.count,
  }));

  const statusData = storage.byStatus.map((entry) => ({
    name: entry.status,
    value: entry.count,
  }));

  return (
    <section
      aria-label="Storage breakdown charts"
      className="grid grid-cols-1 gap-6 lg:grid-cols-2"
    >
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Storage by image format</CardTitle>
          <CardDescription>
            Original upload bytes per MIME type (total {formatBytes(storage.originalStorageBytes)}).
          </CardDescription>
        </CardHeader>
        <CardContent>
          {mimeData.length === 0 ? (
            <p className="py-12 text-center text-sm text-slate-500">
              No storage data recorded yet.
            </p>
          ) : (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={mimeData} margin={{ top: 8, right: 16, left: 0, bottom: 8 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="label" tick={{ fontSize: 12, fill: '#475569' }} />
                  <YAxis
                    tick={{ fontSize: 12, fill: '#475569' }}
                    tickFormatter={(val: number) => formatBytes(val, 0)}
                    width={72}
                  />
                  <Tooltip
                    formatter={(value) => [formatBytes(Number(value ?? 0)), 'Original size']}
                  />
                  <Bar dataKey="bytes" name="Original storage" fill="#2563eb" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Items by processing status</CardTitle>
          <CardDescription>
            Distribution of uploaded media across worker processing states.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {statusData.length === 0 ? (
            <p className="py-12 text-center text-sm text-slate-500">
              No media items recorded yet.
            </p>
          ) : (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={statusData}
                    dataKey="value"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    outerRadius={80}
                    label
                  >
                    {statusData.map((entry, idx) => (
                      <Cell
                        key={entry.name}
                        fill={CHART_COLORS[idx % CHART_COLORS.length]}
                      />
                    ))}
                  </Pie>
                  <Tooltip />
                  <Legend />
                </PieChart>
              </ResponsiveContainer>
            </div>
          )}
        </CardContent>
      </Card>
    </section>
  );
}
