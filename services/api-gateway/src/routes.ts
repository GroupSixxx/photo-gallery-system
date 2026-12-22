import type { GatewayConfig } from './config';

export interface RouteDefinition {
  name: string;
  prefix: string;
  target: string;
  enabled: boolean;
  maxBodyBytes: number;
}

export function buildRouteTable(cfg: GatewayConfig): RouteDefinition[] {
  return [
    {
      name: 'auth',
      prefix: '/api/v1/auth',
      target: cfg.AUTH_SERVICE_URL,
      enabled: cfg.ENABLE_AUTH_ROUTE,
      maxBodyBytes: cfg.DEFAULT_BODY_LIMIT_BYTES,
    },
    {
      name: 'user',
      prefix: '/api/v1/users',
      target: cfg.USER_SERVICE_URL,
      enabled: cfg.ENABLE_USER_ROUTE,
      maxBodyBytes: cfg.DEFAULT_BODY_LIMIT_BYTES,
    },
    {
      name: 'album',
      prefix: '/api/v1/albums',
      target: cfg.ALBUM_SERVICE_URL,
      enabled: cfg.ENABLE_ALBUM_ROUTE,
      maxBodyBytes: cfg.DEFAULT_BODY_LIMIT_BYTES,
    },
    {
      name: 'media',
      prefix: '/api/v1/media-items',
      target: cfg.MEDIA_SERVICE_URL,
      enabled: cfg.ENABLE_MEDIA_ROUTE,
      maxBodyBytes: cfg.UPLOAD_BODY_LIMIT_BYTES,
    },
    {
      name: 'comment',
      prefix: '/api/v1/comments',
      target: cfg.COMMENT_SERVICE_URL,
      enabled: cfg.ENABLE_COMMENT_ROUTE,
      maxBodyBytes: cfg.DEFAULT_BODY_LIMIT_BYTES,
    },
    {
      name: 'sharing',
      prefix: '/api/v1/sharing',
      target: cfg.SHARING_SERVICE_URL,
      enabled: cfg.ENABLE_SHARING_ROUTE,
      maxBodyBytes: cfg.DEFAULT_BODY_LIMIT_BYTES,
    },
    {
      name: 'notification',
      prefix: '/api/v1/notifications',
      target: cfg.NOTIFICATION_SERVICE_URL,
      enabled: cfg.ENABLE_NOTIFICATION_ROUTE,
      maxBodyBytes: cfg.DEFAULT_BODY_LIMIT_BYTES,
    },
    {
      name: 'reporting',
      prefix: '/api/v1/reports',
      target: cfg.REPORTING_SERVICE_URL,
      enabled: cfg.ENABLE_REPORTING_ROUTE,
      maxBodyBytes: cfg.DEFAULT_BODY_LIMIT_BYTES,
    },
  ];
}
