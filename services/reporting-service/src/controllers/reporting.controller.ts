import ExcelJS from 'exceljs';
import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { reportingConsumer } from '../consumers/rabbitmq.consumer';
import { checkDatabaseHealth } from '../lib/prisma';
import { reportingService } from '../services/reporting.service';
import { Errors } from '../utils/errors';

const datePattern = /^\d{4}-\d{2}-\d{2}$/;

const activityQuerySchema = z.object({
  from: z.string().regex(datePattern, 'from must be YYYY-MM-DD').optional(),
  to: z.string().regex(datePattern, 'to must be YYYY-MM-DD').optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});

const exportQuerySchema = z.object({
  format: z.enum(['csv', 'xlsx']).default('xlsx'),
  from: z.string().regex(datePattern, 'from must be YYYY-MM-DD').optional(),
  to: z.string().regex(datePattern, 'to must be YYYY-MM-DD').optional(),
});

function escapeCsvCell(value: string | number | null | undefined): string {
  const str = value === null || value === undefined ? '' : String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function livenessController(_req: Request, res: Response): void {
  res.status(200).json({ status: 'ok', service: 'reporting-service' });
}

export async function readinessController(_req: Request, res: Response): Promise<void> {
  const databaseUp = await checkDatabaseHealth();
  const rabbitmqUp = reportingConsumer.isReady();
  const ready = databaseUp && rabbitmqUp;
  res.status(ready ? 200 : 503).json({
    status: ready ? 'ready' : 'not_ready',
    checks: {
      database: databaseUp ? 'up' : 'down',
      rabbitmq: rabbitmqUp ? 'up' : 'down',
    },
  });
}

export async function getSummaryController(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const auth = req.auth;
    if (!auth) throw Errors.unauthenticated();
    const data = await reportingService.getSummary(auth.sub);
    res.status(200).json({ data });
  } catch (error) {
    next(error);
  }
}

export async function getActivityController(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const auth = req.auth;
    if (!auth) throw Errors.unauthenticated();
    const parsed = activityQuerySchema.safeParse(req.query);
    if (!parsed.success) throw Errors.validation(parsed.error.issues);
    const result = await reportingService.getActivity({
      userId: auth.sub,
      ...parsed.data,
    });
    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
}

export async function getStorageController(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const auth = req.auth;
    if (!auth) throw Errors.unauthenticated();
    const data = await reportingService.getStorage(auth.sub);
    res.status(200).json({ data });
  } catch (error) {
    next(error);
  }
}

export async function getAdminOverviewController(
  _req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const data = await reportingService.getAdminOverview();
    res.status(200).json({ data });
  } catch (error) {
    next(error);
  }
}

export async function exportAdminReportController(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const auth = req.auth;
    if (!auth) throw Errors.unauthenticated();
    const parsed = exportQuerySchema.safeParse(req.query);
    if (!parsed.success) throw Errors.validation(parsed.error.issues);

    await reportingService.recordReportExport({
      userId: auth.sub,
      format: parsed.data.format,
      scope: 'ADMIN',
    });

    const overview = await reportingService.getAdminOverview();
    const today = new Date().toISOString().slice(0, 10);

    if (parsed.data.format === 'csv') {
      const lines: string[] = [
        'Section,Metric,Value',
        `System Overview,Tracked users,${overview.totalUsers}`,
        `System Overview,Total albums,${overview.totalAlbums}`,
        `System Overview,Total media items,${overview.totalMedia}`,
        `System Overview,Original storage (bytes),${overview.totalOriginalStorageBytes}`,
        `System Overview,Variant storage (bytes),${overview.totalVariantStorageBytes}`,
        `System Overview,Total storage (bytes),${overview.totalStorageBytes}`,
        `System Overview,Total views,${overview.totalViews}`,
        `System Overview,Photo views,${overview.totalMediaViews}`,
        `System Overview,Album views,${overview.totalAlbumViews}`,
        `System Overview,Total downloads,${overview.totalDownloads}`,
        `System Overview,Total exports,${overview.totalExports}`,
        `System Overview,Active shares,${overview.totalActiveShares}`,
        `System Overview,Total comments,${overview.totalComments}`,
        `System Overview,Failed processing,${overview.totalFailedProcessing}`,
        `System Overview,Notifications sent,${overview.totalNotificationsSent}`,
        `System Overview,Notifications failed,${overview.totalNotificationsFailed}`,
        '',
        'Album Purpose,Albums,Views',
        ...overview.byAlbumPurpose.map((p) =>
          [escapeCsvCell(p.purpose), p.albumCount, p.viewCount].join(','),
        ),
        '',
        'MIME Type,Count,Original Bytes',
        ...overview.mediaByMimeType.map((m) =>
          [escapeCsvCell(m.mimeType), m.count, m.originalStorageBytes].join(','),
        ),
        '',
        'User ID,Albums,Media,Storage Bytes,Views,Downloads,Exports,Shares,Comments',
        ...overview.perUserStats.map((u) =>
          [
            escapeCsvCell(u.userId),
            u.albumCount,
            u.mediaCount,
            u.totalStorageBytes,
            u.totalViews,
            u.downloads,
            u.exportsCount,
            u.activeShares,
            u.comments,
          ].join(','),
        ),
      ];

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="system-analytics-${today}.csv"`,
      );
      res.status(200).send(`\uFEFF${lines.join('\r\n')}`);
      return;
    }

    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'Photo Gallery System';
    workbook.created = new Date();

    const overviewSheet = workbook.addWorksheet('System Overview');
    overviewSheet.columns = [
      { header: 'Metric', key: 'metric', width: 32 },
      { header: 'Value', key: 'value', width: 20 },
    ];
    overviewSheet.addRows([
      { metric: 'Tracked users', value: overview.totalUsers },
      { metric: 'Total albums', value: overview.totalAlbums },
      { metric: 'Total media items', value: overview.totalMedia },
      { metric: 'Original storage (bytes)', value: overview.totalOriginalStorageBytes },
      { metric: 'Variant storage (bytes)', value: overview.totalVariantStorageBytes },
      { metric: 'Total storage (bytes)', value: overview.totalStorageBytes },
      { metric: 'Total views', value: overview.totalViews },
      { metric: 'Photo views', value: overview.totalMediaViews },
      { metric: 'Album views', value: overview.totalAlbumViews },
      { metric: 'Total downloads', value: overview.totalDownloads },
      { metric: 'Total report exports', value: overview.totalExports },
      { metric: 'Active shares', value: overview.totalActiveShares },
      { metric: 'Total comments', value: overview.totalComments },
      { metric: 'Failed processing', value: overview.totalFailedProcessing },
      { metric: 'Notifications sent', value: overview.totalNotificationsSent },
      { metric: 'Notifications failed', value: overview.totalNotificationsFailed },
    ]);

    const usersSheet = workbook.addWorksheet('Per User Metrics');
    usersSheet.columns = [
      { header: 'User ID', key: 'userId', width: 38 },
      { header: 'Albums', key: 'albumCount', width: 10 },
      { header: 'Media', key: 'mediaCount', width: 10 },
      { header: 'Storage Bytes', key: 'totalStorageBytes', width: 16 },
      { header: 'Views', key: 'totalViews', width: 10 },
      { header: 'Downloads', key: 'downloads', width: 12 },
      { header: 'Exports', key: 'exportsCount', width: 10 },
      { header: 'Active Shares', key: 'activeShares', width: 14 },
      { header: 'Comments', key: 'comments', width: 12 },
    ];
    usersSheet.addRows(overview.perUserStats);

    const purposeSheet = workbook.addWorksheet('By Album Purpose');
    purposeSheet.columns = [
      { header: 'Purpose', key: 'purpose', width: 20 },
      { header: 'Albums', key: 'albumCount', width: 14 },
      { header: 'Views', key: 'viewCount', width: 14 },
    ];
    purposeSheet.addRows(overview.byAlbumPurpose);

    const storageSheet = workbook.addWorksheet('Storage by Format');
    storageSheet.columns = [
      { header: 'MIME Type', key: 'mimeType', width: 22 },
      { header: 'Count', key: 'count', width: 14 },
      { header: 'Original Bytes', key: 'originalStorageBytes', width: 20 },
    ];
    storageSheet.addRows(overview.mediaByMimeType);

    const activitySheet = workbook.addWorksheet('Daily Activity');
    activitySheet.columns = [
      { header: 'Date (UTC)', key: 'date', width: 16 },
      { header: 'Uploads', key: 'uploads', width: 12 },
      { header: 'Views', key: 'views', width: 12 },
      { header: 'Downloads', key: 'downloads', width: 12 },
      { header: 'Comments', key: 'comments', width: 12 },
      { header: 'Shares', key: 'shares', width: 12 },
      { header: 'Total', key: 'total', width: 12 },
    ];
    activitySheet.addRows(overview.recentDailyActivity);

    const buffer = await workbook.xlsx.writeBuffer();
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="system-analytics-${today}.xlsx"`,
    );
    res.status(200).send(Buffer.from(buffer));
  } catch (error) {
    next(error);
  }
}

export async function exportReportController(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const auth = req.auth;
    if (!auth) throw Errors.unauthenticated();
    const parsed = exportQuerySchema.safeParse(req.query);
    if (!parsed.success) throw Errors.validation(parsed.error.issues);

    const [summary, storage, activity] = await Promise.all([
      reportingService.getSummary(auth.sub),
      reportingService.getStorage(auth.sub),
      reportingService.getActivity({
        userId: auth.sub,
        from: parsed.data.from,
        to: parsed.data.to,
        page: 1,
        limit: 1000,
      }),
    ]);

    await reportingService.recordReportExport({
      userId: auth.sub,
      format: parsed.data.format,
      scope: 'USER',
    });

    const today = new Date().toISOString().slice(0, 10);

    if (parsed.data.format === 'csv') {
      const lines: string[] = [
        'Section,Metric,Value',
        `Summary,Albums,${summary.albumCount}`,
        `Summary,Media items,${summary.mediaCount}`,
        `Summary,Original storage (bytes),${summary.originalStorageBytes}`,
        `Summary,Variant storage (bytes),${summary.variantStorageBytes}`,
        `Summary,Total storage (bytes),${summary.totalStorageBytes}`,
        `Summary,Media views,${summary.mediaViewCount}`,
        `Summary,Album views,${summary.albumViewCount}`,
        `Summary,Downloads,${summary.mediaDownloadCount}`,
        `Summary,Comments,${summary.commentCount}`,
        `Summary,Active shares,${summary.activeShareCount}`,
        `Summary,Failed processing,${summary.failedProcessingCount}`,
        '',
        'Album Purpose,Albums,Views',
        ...storage.byAlbumPurpose.map((p) =>
          [escapeCsvCell(p.purpose), p.albumCount, p.viewCount].join(','),
        ),
        '',
        'Date (UTC),Category,Count',
        ...activity.data.map((row) =>
          [escapeCsvCell(row.date), escapeCsvCell(row.category), row.count].join(','),
        ),
      ];

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="photo-gallery-report-${today}.csv"`,
      );
      res.status(200).send(`\uFEFF${lines.join('\r\n')}`);
      return;
    }

    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'Photo Gallery System';
    workbook.created = new Date();

    const summarySheet = workbook.addWorksheet('Summary');
    summarySheet.columns = [
      { header: 'Metric', key: 'metric', width: 32 },
      { header: 'Value', key: 'value', width: 20 },
    ];
    summarySheet.addRows([
      { metric: 'Albums', value: summary.albumCount },
      { metric: 'Media items', value: summary.mediaCount },
      { metric: 'Original storage (bytes)', value: summary.originalStorageBytes },
      { metric: 'Variant storage (bytes)', value: summary.variantStorageBytes },
      { metric: 'Total storage (bytes)', value: summary.totalStorageBytes },
      { metric: 'Media views', value: summary.mediaViewCount },
      { metric: 'Album views', value: summary.albumViewCount },
      { metric: 'Media downloads', value: summary.mediaDownloadCount },
      { metric: 'Comments', value: summary.commentCount },
      { metric: 'Active shares', value: summary.activeShareCount },
      { metric: 'Failed processing', value: summary.failedProcessingCount },
      { metric: 'Notifications sent', value: summary.notificationSentCount },
      { metric: 'Notifications failed', value: summary.notificationFailCount },
    ]);

    const purposeSheet = workbook.addWorksheet('By Album Purpose');
    purposeSheet.columns = [
      { header: 'Purpose', key: 'purpose', width: 20 },
      { header: 'Albums', key: 'albumCount', width: 14 },
      { header: 'Views', key: 'viewCount', width: 14 },
    ];
    purposeSheet.addRows(storage.byAlbumPurpose);

    const storageSheet = workbook.addWorksheet('Storage by Format');
    storageSheet.columns = [
      { header: 'MIME Type', key: 'mimeType', width: 22 },
      { header: 'Count', key: 'count', width: 14 },
      { header: 'Original Bytes', key: 'originalStorageBytes', width: 20 },
    ];
    storageSheet.addRows(storage.byMimeType);

    const activitySheet = workbook.addWorksheet('Daily Activity');
    activitySheet.columns = [
      { header: 'Date (UTC)', key: 'date', width: 16 },
      { header: 'Category', key: 'category', width: 28 },
      { header: 'Count', key: 'count', width: 12 },
    ];
    activitySheet.addRows(activity.data);

    const buffer = await workbook.xlsx.writeBuffer();
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="photo-gallery-report-${today}.xlsx"`,
    );
    res.status(200).send(Buffer.from(buffer));
  } catch (error) {
    next(error);
  }
}
