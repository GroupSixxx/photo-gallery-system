import { reportingEventSchema } from '../events/reporting-events.schema';
import {
  reportingRepository,
  type AdminOverviewDto,
  type ReportingRepository,
  type StorageBreakdownDto,
  type UserSummaryDto,
} from '../repositories/reporting.repository';

export type ReportingEventDecision =
  | { action: 'ack'; status: 'applied' | 'duplicate' | 'ignored' }
  | { action: 'retry'; reasonCode: string }
  | { action: 'dlq'; reasonCode: string };

export class ReportingService {
  private readonly repository: ReportingRepository;

  constructor(deps: { repository?: ReportingRepository } = {}) {
    this.repository = deps.repository ?? reportingRepository;
  }

  async ingestEvent(
    rawBody: Buffer,
    retryCount: number,
    maxRetries: number,
  ): Promise<ReportingEventDecision> {
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawBody.toString('utf8'));
    } catch {
      return { action: 'dlq', reasonCode: 'INVALID_JSON' };
    }

    const parsed = reportingEventSchema.safeParse(parsedJson);
    if (!parsed.success) {
      // Unrecognized event types on wildcard bindings are ignored safely;
      // malformed envelopes/bad versions go to DLQ.
      if (
        typeof parsedJson === 'object' &&
        parsedJson !== null &&
        (parsedJson as { version?: unknown }).version === 1 &&
        typeof (parsedJson as { eventType?: unknown }).eventType === 'string' &&
        typeof (parsedJson as { eventId?: unknown }).eventId === 'string'
      ) {
        return { action: 'ack', status: 'ignored' };
      }
      return { action: 'dlq', reasonCode: 'INVALID_EVENT' };
    }

    try {
      const status = await this.repository.applyEvent(parsed.data);
      return { action: 'ack', status };
    } catch {
      if (retryCount >= maxRetries) {
        return { action: 'dlq', reasonCode: 'PROJECTION_DB_ERROR' };
      }
      return { action: 'retry', reasonCode: 'PROJECTION_DB_ERROR' };
    }
  }

  getSummary(userId: string): Promise<UserSummaryDto> {
    return this.repository.getUserSummary(userId);
  }

  getAdminOverview(): Promise<AdminOverviewDto> {
    return this.repository.getAdminOverview();
  }

  recordReportExport(input: {
    userId: string;
    format: 'xlsx' | 'csv';
    scope: 'USER' | 'ADMIN';
  }): Promise<void> {
    return this.repository.recordReportExport(input);
  }

  async getActivity(input: {
    userId: string;
    from?: string;
    to?: string;
    page: number;
    limit: number;
  }) {
    const skip = (input.page - 1) * input.limit;
    const { items, total } = await this.repository.listDailyActivity({
      userId: input.userId,
      from: input.from,
      to: input.to,
      skip,
      take: input.limit,
    });
    return {
      data: items,
      meta: {
        page: input.page,
        limit: input.limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / input.limit),
      },
    };
  }

  getStorage(userId: string): Promise<StorageBreakdownDto> {
    return this.repository.getStorageBreakdown(userId);
  }
}

export const reportingService = new ReportingService();
