import { HealthService } from './health.service.js';

describe('HealthService', () => {
  it('returns a structured service response', () => {
    const response = new HealthService().getStatus();

    expect(response.status).toBe('ok');
    expect(response.service).toBe('invoice-intelligence-api');
    expect(new Date(response.timestamp).toISOString()).toBe(response.timestamp);
  });
});
