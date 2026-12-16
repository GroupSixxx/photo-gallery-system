import { checkDatabaseConnection } from "../config/database.js";

export interface HealthCheckReport {
  statusCode: 200 | 503;
  body: {
    success: boolean;
    status: "healthy" | "degraded";
    services: {
      api: "healthy";
      database: "connected" | "unavailable";
    };
    timestamp: string;
  };
}

/**
 * Evaluates API readiness and live PostgreSQL connectivity without exposing credentials.
 */
export async function getHealthStatus(): Promise<HealthCheckReport> {
  const dbHealth = await checkDatabaseConnection();
  const timestamp = new Date().toISOString();

  if (!dbHealth.connected) {
    console.warn(
      `[health] Database connectivity check failed: ${dbHealth.error ?? "unavailable"}`
    );
    return {
      statusCode: 503,
      body: {
        success: false,
        status: "degraded",
        services: {
          api: "healthy",
          database: "unavailable",
        },
        timestamp,
      },
    };
  }

  return {
    statusCode: 200,
    body: {
      success: true,
      status: "healthy",
      services: {
        api: "healthy",
        database: "connected",
      },
      timestamp,
    },
  };
}
