import { HttpException } from '@nestjs/common';
import type { ArgumentsHost } from '@nestjs/common';
import { ApiExceptionFilter } from './api-exception.filter.js';

describe('ApiExceptionFilter', () => {
  it('does not expose server exception details or query parameters', () => {
    const response = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn(),
    };
    const request = {
      path: '/api/resource',
      url: '/api/resource?token=private-value',
    };
    const host = {
      switchToHttp: () => ({
        getResponse: () => response,
        getRequest: () => request,
      }),
    } as unknown as ArgumentsHost;

    new ApiExceptionFilter().catch(
      new HttpException('database connection detail', 500),
      host,
    );

    expect(response.status).toHaveBeenCalledWith(500);
    expect(response.json).toHaveBeenCalledWith(
      expect.objectContaining({
        message: 'An unexpected server error occurred.',
        path: '/api/resource',
      }),
    );
    expect(JSON.stringify(response.json.mock.calls)).not.toContain(
      'database connection detail',
    );
    expect(JSON.stringify(response.json.mock.calls)).not.toContain(
      'private-value',
    );
  });
});
