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
import { chartTheme } from './chartTheme';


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

  const purposeData = (storage.byAlbumPurpose ?? []).map((entry) => ({
    purpose: entry.purpose.charAt(0) + entry.purpose.slice(1).toLowerCase(),
    albums: entry.albumCount,
    views: entry.viewCount,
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
                  <CartesianGrid strokeDasharray="3 3" stroke={chartTheme.grid} />
                  <XAxis dataKey="label" tick={{ fontSize: 12, fill: chartTheme.text }} />
                  <YAxis
                    tick={{ fontSize: 12, fill: chartTheme.text }}
                    tickFormatter={(val: number) => formatBytes(val, 0)}
                    width={72}
                  />
                  <Tooltip
                    contentStyle={chartTheme.tooltip}
                    formatter={(value) => [formatBytes(Number(value ?? 0)), 'Original size']}
                  />
                  <Bar dataKey="bytes" name="Original storage" fill={chartTheme.blue} radius={[10, 10, 0, 0]} />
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
                    label={{ fill: chartTheme.text, fontSize: 12 }}
                  >
                    {statusData.map((entry, idx) => (
                      <Cell
                        key={entry.name}
                        fill={chartTheme.palette[idx % chartTheme.palette.length]}
                      />
                    ))}
                  </Pie>
                  <Tooltip contentStyle={chartTheme.tooltip} />
                  <Legend wrapperStyle={{ color: chartTheme.text, fontSize: 12 }} />
                </PieChart>
              </ResponsiveContainer>
            </div>
          )}
        </CardContent>
      </Card>

      <Card className="lg:col-span-2">
        <CardHeader>
          <CardTitle className="text-base">Albums & views by purpose</CardTitle>
          <CardDescription>
            Compare how many albums and views belong to each album category.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {purposeData.length === 0 ? (
            <p className="py-10 text-center text-sm text-slate-500">
              No album purpose metrics recorded yet.
            </p>
          ) : (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={purposeData} margin={{ top: 8, right: 16, left: 0, bottom: 8 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={chartTheme.grid} />
                  <XAxis dataKey="purpose" tick={{ fontSize: 12, fill: chartTheme.text }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: chartTheme.text }} />
                  <Tooltip contentStyle={chartTheme.tooltip} />
                  <Legend wrapperStyle={{ color: chartTheme.text, fontSize: 12 }} />
                  <Bar dataKey="albums" name="Albums" fill={chartTheme.blue} radius={[8, 8, 0, 0]} />
                  <Bar dataKey="views" name="Views" fill={chartTheme.palette[0]} radius={[8, 8, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </CardContent>
      </Card>
    </section>
  );
}
