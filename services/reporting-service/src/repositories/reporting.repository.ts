import { Prisma } from '@prisma/client';
import {
  toUtcDateBucket,
  type ReportingDomainEvent,
} from '../events/reporting-events.schema';
import { prisma } from '../lib/prisma';

export interface UserSummaryDto {
  userId: string;
  albumCount: number;
  mediaCount: number;
  originalStorageBytes: number;
  variantStorageBytes: number;
  totalStorageBytes: number;
  failedProcessingCount: number;
  commentCount: number;
  activeShareCount: number;
  notificationSentCount: number;
  notificationFailCount: number;
  mediaViewCount: number;
  mediaDownloadCount: number;
  albumViewCount: number;
  updatedAt: string | null;
}

export interface StorageBreakdownDto {
  originalStorageBytes: number;
  variantStorageBytes: number;
  totalStorageBytes: number;
  byMimeType: Array<{ mimeType: string; count: number; originalStorageBytes: number }>;
  byStatus: Array<{ status: string; count: number }>;
  byAlbumPurpose: Array<{ purpose: string; albumCount: number; viewCount: number }>;
}

export interface AdminPerUserStatDto {
  userId: string;
  albumCount: number;
  mediaCount: number;
  originalStorageBytes: number;
  variantStorageBytes: number;
  totalStorageBytes: number;
  mediaViewCount: number;
  albumViewCount: number;
  totalViews: number;
  downloads: number;
  activeShares: number;
  comments: number;
  failedProcessing: number;
  notificationsSent: number;
  notificationsFailed: number;
  exportsCount: number;
  updatedAt: string;
}

export interface AdminOverviewDto {
  totalUsers: number;
  totalAlbums: number;
  totalMedia: number;
  totalOriginalStorageBytes: number;
  totalVariantStorageBytes: number;
  totalStorageBytes: number;
  totalViews: number;
  totalMediaViews: number;
  totalAlbumViews: number;
  totalDownloads: number;
  totalActiveShares: number;
  totalComments: number;
  totalFailedProcessing: number;
  totalNotificationsSent: number;
  totalNotificationsFailed: number;
  totalExports: number;
  exportsByFormat: Array<{ format: string; count: number }>;
  mediaByMimeType: Array<{ mimeType: string; count: number; originalStorageBytes: number }>;
  mediaByStatus: Array<{ status: string; count: number }>;
  byAlbumPurpose: Array<{ purpose: string; albumCount: number; viewCount: number }>;
  recentDailyActivity: Array<{
    date: string;
    uploads: number;
    views: number;
    downloads: number;
    comments: number;
    shares: number;
    total: number;
  }>;
  perUserStats: AdminPerUserStatDto[];
}

export interface ReportingRepository {
  applyEvent(event: ReportingDomainEvent): Promise<'applied' | 'duplicate'>;
  getUserSummary(userId: string): Promise<UserSummaryDto>;
  getAdminOverview(): Promise<AdminOverviewDto>;
  recordReportExport(input: {
    userId: string;
    format: 'xlsx' | 'csv';
    scope: 'USER' | 'ADMIN';
  }): Promise<void>;
  listDailyActivity(input: {
    userId: string;
    from?: string;
    to?: string;
    skip: number;
    take: number;
  }): Promise<{
    items: Array<{ date: string; category: string; count: number }>;
    total: number;
  }>;
  getStorageBreakdown(userId: string): Promise<StorageBreakdownDto>;
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

function clampNonNegative(value: bigint): bigint {
  return value < 0n ? 0n : value;
}

function clampNonNegativeInt(value: number): number {
  return value < 0 ? 0 : value;
}

async function ensureSummary(tx: Prisma.TransactionClient, userId: string) {
  return tx.userSummaryMetric.upsert({
    where: { userId },
    create: { userId },
    update: {},
  });
}

async function bumpActivity(
  tx: Prisma.TransactionClient,
  userId: string,
  isoTimestamp: string,
  category: string,
): Promise<void> {
  const dateBucket = toUtcDateBucket(isoTimestamp);
  await tx.dailyActivityMetric.upsert({
    where: {
      userId_dateBucket_category: { userId, dateBucket, category },
    },
    create: { userId, dateBucket, category, count: 1 },
    update: { count: { increment: 1 } },
  });
}

export const reportingRepository: ReportingRepository = {
  async applyEvent(event: ReportingDomainEvent): Promise<'applied' | 'duplicate'> {
    try {
      return await prisma.$transaction(async (tx) => {
        const seen = await tx.processedEvent.findUnique({
          where: { eventId: event.eventId },
        });
        if (seen) {
          return 'duplicate';
        }

        await tx.processedEvent.create({
          data: {
            eventId: event.eventId,
            eventType: event.eventType,
            occurredAt: new Date(event.occurredAt),
          },
        });

        switch (event.eventType) {
          case 'auth.user.registered':
            await ensureSummary(tx, event.data.userId);
            await bumpActivity(tx, event.data.userId, event.data.registeredAt, 'account_registered');
            break;

          case 'album.created': {
            const existing = await tx.albumProjection.findUnique({
              where: { albumId: event.data.albumId },
            });
            if (!existing) {
              await tx.albumProjection.create({
                data: {
                  albumId: event.data.albumId,
                  ownerId: event.data.ownerId,
                  purpose: event.data.purpose ?? 'OTHER',
                },
              });
              await ensureSummary(tx, event.data.ownerId);
              await tx.userSummaryMetric.update({
                where: { userId: event.data.ownerId },
                data: { albumCount: { increment: 1 } },
              });
            }
            await bumpActivity(tx, event.data.ownerId, event.data.createdAt, 'album_created');
            break;
          }

          case 'album.updated': {
            if (event.data.purpose) {
              await tx.albumProjection.updateMany({
                where: { albumId: event.data.albumId },
                data: { purpose: event.data.purpose },
              });
            }
            break;
          }

          case 'album.viewed': {
            await tx.albumProjection.updateMany({
              where: { albumId: event.data.albumId, deletedAt: null },
              data: { viewCount: { increment: 1 } },
            });
            await ensureSummary(tx, event.data.ownerId);
            await tx.userSummaryMetric.update({
              where: { userId: event.data.ownerId },
              data: { albumViewCount: { increment: 1 } },
            });
            await bumpActivity(tx, event.data.ownerId, event.data.viewedAt, 'album_viewed');
            break;
          }

          case 'media.viewed': {
            await tx.mediaProjection.updateMany({
              where: { mediaId: event.data.mediaId, deletedAt: null },
              data: { viewCount: { increment: 1 } },
            });
            await ensureSummary(tx, event.data.ownerId);
            await tx.userSummaryMetric.update({
              where: { userId: event.data.ownerId },
              data: { mediaViewCount: { increment: 1 } },
            });
            await bumpActivity(tx, event.data.ownerId, event.data.occurredAt, 'media_viewed');
            break;
          }

          case 'media.downloaded': {
            await tx.mediaProjection.updateMany({
              where: { mediaId: event.data.mediaId, deletedAt: null },
              data: { downloadCount: { increment: 1 } },
            });
            await ensureSummary(tx, event.data.ownerId);
            await tx.userSummaryMetric.update({
              where: { userId: event.data.ownerId },
              data: { mediaDownloadCount: { increment: 1 } },
            });
            await bumpActivity(tx, event.data.ownerId, event.data.occurredAt, 'media_downloaded');
            break;
          }

          case 'album.deleted': {
            const existing = await tx.albumProjection.findUnique({
              where: { albumId: event.data.albumId },
            });
            if (existing && !existing.deletedAt) {
              await tx.albumProjection.update({
                where: { albumId: event.data.albumId },
                data: { deletedAt: new Date(event.data.deletedAt) },
              });
              const summary = await ensureSummary(tx, existing.ownerId);
              await tx.userSummaryMetric.update({
                where: { userId: existing.ownerId },
                data: { albumCount: clampNonNegativeInt(summary.albumCount - 1) },
              });
            }
            await bumpActivity(tx, event.data.ownerId, event.data.deletedAt, 'album_deleted');
            break;
          }

          case 'media.uploaded': {
            const existing = await tx.mediaProjection.findUnique({
              where: { mediaId: event.data.mediaId },
            });
            if (!existing) {
              const sizeBig = BigInt(event.data.sizeBytes);
              await tx.mediaProjection.create({
                data: {
                  mediaId: event.data.mediaId,
                  ownerId: event.data.ownerId,
                  mimeType: event.data.mimeType,
                  sizeBytes: sizeBig,
                  status: 'PENDING',
                },
              });
              await ensureSummary(tx, event.data.ownerId);
              await tx.userSummaryMetric.update({
                where: { userId: event.data.ownerId },
                data: {
                  mediaCount: { increment: 1 },
                  originalStorageBytes: { increment: sizeBig },
                },
              });
            }
            await bumpActivity(tx, event.data.ownerId, event.data.uploadedAt, 'media_uploaded');
            break;
          }

          case 'media.processing_completed': {
            const variantBytes = event.data.variants.reduce(
              (acc, v) => acc + BigInt(v.sizeBytes),
              0n,
            );
            const existing = await tx.mediaProjection.findUnique({
              where: { mediaId: event.data.mediaId },
            });
            if (existing && !existing.deletedAt) {
              const delta = variantBytes - existing.variantSizeBytes;
              await tx.mediaProjection.update({
                where: { mediaId: event.data.mediaId },
                data: { status: 'READY', variantSizeBytes: variantBytes },
              });
              const summary = await ensureSummary(tx, existing.ownerId);
              await tx.userSummaryMetric.update({
                where: { userId: existing.ownerId },
                data: {
                  variantStorageBytes: clampNonNegative(summary.variantStorageBytes + delta),
                },
              });
            }
            await bumpActivity(tx, event.data.ownerId, event.data.completedAt, 'media_processed');
            break;
          }

          case 'media.processing_failed': {
            const existing = await tx.mediaProjection.findUnique({
              where: { mediaId: event.data.mediaId },
            });
            if (existing && !existing.deletedAt && existing.status !== 'FAILED') {
              await tx.mediaProjection.update({
                where: { mediaId: event.data.mediaId },
                data: { status: 'FAILED' },
              });
              await ensureSummary(tx, existing.ownerId);
              await tx.userSummaryMetric.update({
                where: { userId: existing.ownerId },
                data: { failedProcessingCount: { increment: 1 } },
              });
            }
            await bumpActivity(
              tx,
              event.data.ownerId,
              event.data.failedAt,
              'media_processing_failed',
            );
            break;
          }

          case 'media.deleted': {
            const existing = await tx.mediaProjection.findUnique({
              where: { mediaId: event.data.mediaId },
            });
            if (existing && !existing.deletedAt) {
              await tx.mediaProjection.update({
                where: { mediaId: event.data.mediaId },
                data: { deletedAt: new Date(event.data.deletedAt) },
              });
              const summary = await ensureSummary(tx, existing.ownerId);
              await tx.userSummaryMetric.update({
                where: { userId: existing.ownerId },
                data: {
                  mediaCount: clampNonNegativeInt(summary.mediaCount - 1),
                  originalStorageBytes: clampNonNegative(
                    summary.originalStorageBytes - existing.sizeBytes,
                  ),
                  variantStorageBytes: clampNonNegative(
                    summary.variantStorageBytes - existing.variantSizeBytes,
                  ),
                  failedProcessingCount:
                    existing.status === 'FAILED'
                      ? clampNonNegativeInt(summary.failedProcessingCount - 1)
                      : summary.failedProcessingCount,
                },
              });
            }
            await bumpActivity(tx, event.data.ownerId, event.data.deletedAt, 'media_deleted');
            break;
          }

          case 'comment.created': {
            const existing = await tx.commentProjection.findUnique({
              where: { commentId: event.data.commentId },
            });
            if (!existing) {
              await tx.commentProjection.create({
                data: { commentId: event.data.commentId, authorId: event.data.authorId },
              });
              await ensureSummary(tx, event.data.authorId);
              await tx.userSummaryMetric.update({
                where: { userId: event.data.authorId },
                data: { commentCount: { increment: 1 } },
              });
            }
            await bumpActivity(tx, event.data.authorId, event.data.createdAt, 'comment_created');
            break;
          }

          case 'comment.deleted': {
            const existing = await tx.commentProjection.findUnique({
              where: { commentId: event.data.commentId },
            });
            if (existing && !existing.deletedAt) {
              await tx.commentProjection.update({
                where: { commentId: event.data.commentId },
                data: { deletedAt: new Date(event.data.deletedAt) },
              });
              const summary = await ensureSummary(tx, existing.authorId);
              await tx.userSummaryMetric.update({
                where: { userId: existing.authorId },
                data: { commentCount: clampNonNegativeInt(summary.commentCount - 1) },
              });
            }
            await bumpActivity(tx, event.data.authorId, event.data.deletedAt, 'comment_deleted');
            break;
          }

          case 'sharing.created': {
            const existing = await tx.shareProjection.findUnique({
              where: { shareId: event.data.shareId },
            });
            if (!existing) {
              await tx.shareProjection.create({
                data: { shareId: event.data.shareId, ownerId: event.data.ownerId, active: true },
              });
              await ensureSummary(tx, event.data.ownerId);
              await tx.userSummaryMetric.update({
                where: { userId: event.data.ownerId },
                data: { activeShareCount: { increment: 1 } },
              });
            }
            await bumpActivity(tx, event.data.ownerId, event.data.createdAt, 'share_created');
            break;
          }

          case 'sharing.revoked': {
            const existing = await tx.shareProjection.findUnique({
              where: { shareId: event.data.shareId },
            });
            if (existing && existing.active) {
              await tx.shareProjection.update({
                where: { shareId: event.data.shareId },
                data: { active: false },
              });
              const summary = await ensureSummary(tx, existing.ownerId);
              await tx.userSummaryMetric.update({
                where: { userId: existing.ownerId },
                data: { activeShareCount: clampNonNegativeInt(summary.activeShareCount - 1) },
              });
              await bumpActivity(tx, existing.ownerId, event.data.revokedAt, 'share_revoked');
            }
            break;
          }

          case 'notification.sent':
            await ensureSummary(tx, event.data.userId);
            await tx.userSummaryMetric.update({
              where: { userId: event.data.userId },
              data: { notificationSentCount: { increment: 1 } },
            });
            break;

          case 'notification.failed':
            await ensureSummary(tx, event.data.userId);
            await tx.userSummaryMetric.update({
              where: { userId: event.data.userId },
              data: { notificationFailCount: { increment: 1 } },
            });
            break;
        }

        return 'applied';
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        return 'duplicate';
      }
      throw error;
    }
  },

  async getUserSummary(userId: string): Promise<UserSummaryDto> {
    const row = await prisma.userSummaryMetric.findUnique({ where: { userId } });
    if (!row) {
      return {
        userId,
        albumCount: 0,
        mediaCount: 0,
        originalStorageBytes: 0,
        variantStorageBytes: 0,
        totalStorageBytes: 0,
        failedProcessingCount: 0,
        commentCount: 0,
        activeShareCount: 0,
        notificationSentCount: 0,
        notificationFailCount: 0,
        mediaViewCount: 0,
        mediaDownloadCount: 0,
        albumViewCount: 0,
        updatedAt: null,
      };
    }

    const original = Number(row.originalStorageBytes);
    const variant = Number(row.variantStorageBytes);
    return {
      userId: row.userId,
      albumCount: row.albumCount,
      mediaCount: row.mediaCount,
      originalStorageBytes: original,
      variantStorageBytes: variant,
      totalStorageBytes: original + variant,
      failedProcessingCount: row.failedProcessingCount,
      commentCount: row.commentCount,
      activeShareCount: row.activeShareCount,
      notificationSentCount: row.notificationSentCount,
      notificationFailCount: row.notificationFailCount,
      mediaViewCount: row.mediaViewCount,
      mediaDownloadCount: row.mediaDownloadCount,
      albumViewCount: row.albumViewCount,
      updatedAt: row.updatedAt.toISOString(),
    };
  },

  async recordReportExport(input: {
    userId: string;
    format: 'xlsx' | 'csv';
    scope: 'USER' | 'ADMIN';
  }): Promise<void> {
    await prisma.reportExportLog.create({
      data: {
        userId: input.userId,
        format: input.format,
        scope: input.scope,
      },
    });
  },

  async getAdminOverview(): Promise<AdminOverviewDto> {
    const [summaries, albums, mediaItems, exportLogs, activityRows] = await prisma.$transaction([
      prisma.userSummaryMetric.findMany(),
      prisma.albumProjection.findMany({
        where: { deletedAt: null },
        select: { purpose: true, viewCount: true },
      }),
      prisma.mediaProjection.findMany({
        where: { deletedAt: null },
        select: { mimeType: true, status: true, sizeBytes: true },
      }),
      prisma.reportExportLog.findMany({
        select: { userId: true, format: true },
      }),
      prisma.dailyActivityMetric.findMany({
        orderBy: [{ dateBucket: 'desc' }],
        take: 1000,
      }),
    ]);

    const exportsByUser = new Map<string, number>();
    const exportsByFormatMap = new Map<string, number>();
    for (const log of exportLogs) {
      exportsByUser.set(log.userId, (exportsByUser.get(log.userId) ?? 0) + 1);
      const fmt = log.format.toLowerCase();
      exportsByFormatMap.set(fmt, (exportsByFormatMap.get(fmt) ?? 0) + 1);
    }

    let totalAlbums = 0;
    let totalMedia = 0;
    let totalOriginal = 0;
    let totalVariant = 0;
    let totalMediaViews = 0;
    let totalAlbumViews = 0;
    let totalDownloads = 0;
    let totalActiveShares = 0;
    let totalComments = 0;
    let totalFailed = 0;
    let totalNotificationsSent = 0;
    let totalNotificationsFailed = 0;

    const perUserStats: AdminPerUserStatDto[] = summaries.map((s) => {
      const orig = Number(s.originalStorageBytes);
      const vari = Number(s.variantStorageBytes);
      const views = s.mediaViewCount + s.albumViewCount;
      totalAlbums += s.albumCount;
      totalMedia += s.mediaCount;
      totalOriginal += orig;
      totalVariant += vari;
      totalMediaViews += s.mediaViewCount;
      totalAlbumViews += s.albumViewCount;
      totalDownloads += s.mediaDownloadCount;
      totalActiveShares += s.activeShareCount;
      totalComments += s.commentCount;
      totalFailed += s.failedProcessingCount;
      totalNotificationsSent += s.notificationSentCount;
      totalNotificationsFailed += s.notificationFailCount;

      return {
        userId: s.userId,
        albumCount: s.albumCount,
        mediaCount: s.mediaCount,
        originalStorageBytes: orig,
        variantStorageBytes: vari,
        totalStorageBytes: orig + vari,
        mediaViewCount: s.mediaViewCount,
        albumViewCount: s.albumViewCount,
        totalViews: views,
        downloads: s.mediaDownloadCount,
        activeShares: s.activeShareCount,
        comments: s.commentCount,
        failedProcessing: s.failedProcessingCount,
        notificationsSent: s.notificationSentCount,
        notificationsFailed: s.notificationFailCount,
        exportsCount: exportsByUser.get(s.userId) ?? 0,
        updatedAt: s.updatedAt.toISOString(),
      };
    });

    const byPurposeMap = new Map<string, { albumCount: number; viewCount: number }>();
    for (const a of albums) {
      const entry = byPurposeMap.get(a.purpose) ?? { albumCount: 0, viewCount: 0 };
      entry.albumCount += 1;
      entry.viewCount += a.viewCount;
      byPurposeMap.set(a.purpose, entry);
    }

    const byMimeMap = new Map<string, { count: number; originalStorageBytes: number }>();
    const byStatusMap = new Map<string, number>();
    for (const m of mediaItems) {
      const mimeEntry = byMimeMap.get(m.mimeType) ?? { count: 0, originalStorageBytes: 0 };
      mimeEntry.count += 1;
      mimeEntry.originalStorageBytes += Number(m.sizeBytes);
      byMimeMap.set(m.mimeType, mimeEntry);
      byStatusMap.set(m.status, (byStatusMap.get(m.status) ?? 0) + 1);
    }

    const dailyMap = new Map<
      string,
      {
        date: string;
        uploads: number;
        views: number;
        downloads: number;
        comments: number;
        shares: number;
        total: number;
      }
    >();
    for (const row of activityRows) {
      const entry = dailyMap.get(row.dateBucket) ?? {
        date: row.dateBucket,
        uploads: 0,
        views: 0,
        downloads: 0,
        comments: 0,
        shares: 0,
        total: 0,
      };
      const cat = row.category.toLowerCase();
      if (cat.includes('upload')) entry.uploads += row.count;
      else if (cat.includes('view')) entry.views += row.count;
      else if (cat.includes('download')) entry.downloads += row.count;
      else if (cat.includes('comment')) entry.comments += row.count;
      else if (cat.includes('shar')) entry.shares += row.count;
      entry.total += row.count;
      dailyMap.set(row.dateBucket, entry);
    }
    const recentDailyActivity = [...dailyMap.values()]
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(-30);

    return {
      totalUsers: summaries.length,
      totalAlbums,
      totalMedia,
      totalOriginalStorageBytes: totalOriginal,
      totalVariantStorageBytes: totalVariant,
      totalStorageBytes: totalOriginal + totalVariant,
      totalViews: totalMediaViews + totalAlbumViews,
      totalMediaViews,
      totalAlbumViews,
      totalDownloads,
      totalActiveShares,
      totalComments,
      totalFailedProcessing: totalFailed,
      totalNotificationsSent,
      totalNotificationsFailed,
      totalExports: exportLogs.length,
      exportsByFormat: [...exportsByFormatMap.entries()].map(([format, count]) => ({
        format,
        count,
      })),
      mediaByMimeType: [...byMimeMap.entries()].map(([mimeType, stats]) => ({
        mimeType,
        count: stats.count,
        originalStorageBytes: stats.originalStorageBytes,
      })),
      mediaByStatus: [...byStatusMap.entries()].map(([status, count]) => ({
        status,
        count,
      })),
      byAlbumPurpose: [...byPurposeMap.entries()].map(([purpose, stats]) => ({
        purpose,
        albumCount: stats.albumCount,
        viewCount: stats.viewCount,
      })),
      recentDailyActivity,
      perUserStats,
    };
  },

  async listDailyActivity({ userId, from, to, skip, take }) {
    const where: Prisma.DailyActivityMetricWhereInput = {
      userId,
      ...(from || to
        ? {
            dateBucket: {
              ...(from ? { gte: from } : {}),
              ...(to ? { lte: to } : {}),
            },
          }
        : {}),
    };

    const [rows, total] = await prisma.$transaction([
      prisma.dailyActivityMetric.findMany({
        where,
        orderBy: [{ dateBucket: 'desc' }, { category: 'asc' }],
        skip,
        take,
      }),
      prisma.dailyActivityMetric.count({ where }),
    ]);

    return {
      items: rows.map((r) => ({ date: r.dateBucket, category: r.category, count: r.count })),
      total,
    };
  },

  async getStorageBreakdown(userId: string): Promise<StorageBreakdownDto> {
    const [active, albums] = await prisma.$transaction([
      prisma.mediaProjection.findMany({
        where: { ownerId: userId, deletedAt: null },
        select: { mimeType: true, status: true, sizeBytes: true, variantSizeBytes: true },
      }),
      prisma.albumProjection.findMany({
        where: { ownerId: userId, deletedAt: null },
        select: { purpose: true, viewCount: true },
      }),
    ]);

    let originalTotal = 0;
    let variantTotal = 0;
    const byMime = new Map<string, { count: number; originalStorageBytes: number }>();
    const byStatus = new Map<string, number>();

    for (const item of active) {
      const orig = Number(item.sizeBytes);
      const vari = Number(item.variantSizeBytes);
      originalTotal += orig;
      variantTotal += vari;

      const mimeEntry = byMime.get(item.mimeType) ?? { count: 0, originalStorageBytes: 0 };
      mimeEntry.count += 1;
      mimeEntry.originalStorageBytes += orig;
      byMime.set(item.mimeType, mimeEntry);

      byStatus.set(item.status, (byStatus.get(item.status) ?? 0) + 1);
    }

    const byPurpose = new Map<string, { albumCount: number; viewCount: number }>();
    for (const album of albums) {
      const entry = byPurpose.get(album.purpose) ?? { albumCount: 0, viewCount: 0 };
      entry.albumCount += 1;
      entry.viewCount += album.viewCount;
      byPurpose.set(album.purpose, entry);
    }

    return {
      originalStorageBytes: originalTotal,
      variantStorageBytes: variantTotal,
      totalStorageBytes: originalTotal + variantTotal,
      byMimeType: [...byMime.entries()].map(([mimeType, stats]) => ({
        mimeType,
        count: stats.count,
        originalStorageBytes: stats.originalStorageBytes,
      })),
      byStatus: [...byStatus.entries()].map(([status, count]) => ({ status, count })),
      byAlbumPurpose: [...byPurpose.entries()].map(([purpose, stats]) => ({
        purpose,
        albumCount: stats.albumCount,
        viewCount: stats.viewCount,
      })),
    };
  },
};
