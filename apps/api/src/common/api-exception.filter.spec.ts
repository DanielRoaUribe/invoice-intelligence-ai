import { HttpException, Logger } from '@nestjs/common';
import type { ArgumentsHost } from '@nestjs/common';
import { ApiExceptionFilter } from './api-exception.filter.js';

describe('ApiExceptionFilter', () => {
  it('does not expose server exception details or query parameters', () => {
    const logger = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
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

    try {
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
    } finally {
      logger.mockRestore();
    }
  });

  it('logs unexpected exceptions without the exception message or query parameters', () => {
    const logger = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const response = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn(),
    };
    const request = {
      method: 'POST',
      route: { path: '/etl/imports' },
      url: '/api/etl/imports?token=private-query-token',
    };
    const host = {
      switchToHttp: () => ({
        getResponse: () => response,
        getRequest: () => request,
      }),
    } as unknown as ArgumentsHost;
    const exception = new Error('password=private-server-message');
    exception.stack = [
      'Error: password=private-server-message',
      '    at persist (etl-persistence.service.ts:1:2)',
      '    at load (C:\\data\\token=private-stack-token\\source.ts:3:4)',
    ].join('\n');

    try {
      new ApiExceptionFilter().catch(exception, host);

      expect(logger).toHaveBeenCalledWith(
        'Unexpected HTTP 500 exception (Error) [POST /etl/imports]',
        '    at persist (etl-persistence.service.ts:1:2)',
      );
      const logOutput = JSON.stringify(logger.mock.calls);
      expect(logOutput).not.toContain('private-server-message');
      expect(logOutput).not.toContain('private-query-token');
      expect(logOutput).not.toContain('private-stack-token');
    } finally {
      logger.mockRestore();
    }
  });
});
