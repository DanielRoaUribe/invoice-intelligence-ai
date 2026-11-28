/** A framework-independent contract returned by the API health endpoint. */
export interface HealthResponse {
  status: 'ok';
  service: string;
  timestamp: string;
}
