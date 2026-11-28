/** A framework-independent contract returned by the API health endpoint. */
export interface HealthResponse {
  status: "ok" | "degraded";
  api: "operational";
  database: "operational" | "unavailable";
  service: string;
  timestamp: string;
}
