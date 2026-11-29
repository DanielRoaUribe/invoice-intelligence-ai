import { ExecutionContext, HttpException } from '@nestjs/common';
import { CallHandler } from '@nestjs/common';
import { RequestSizeLimitInterceptor } from './etl.controller.js';
import { MAX_REQUEST_BYTES } from './etl-contract.js';

function contextWithLength(length: string | undefined) {
  return {
    switchToHttp: () => ({
      getRequest: () => ({
        headers: { 'content-length': length },
      }),
    }),
  } as unknown as ExecutionContext;
}

describe('RequestSizeLimitInterceptor', () => {
  it('rejects missing and over-limit Content-Length values before parsing multipart data', () => {
    const interceptor = new RequestSizeLimitInterceptor();
    const handle = vi.fn();
    const next = { handle } as unknown as CallHandler;

    expect(() =>
      interceptor.intercept(contextWithLength(undefined), next),
    ).toThrow(HttpException);
    expect(() =>
      interceptor.intercept(
        contextWithLength(String(MAX_REQUEST_BYTES + 1)),
        next,
      ),
    ).toThrow(HttpException);
    expect(handle).not.toHaveBeenCalled();
  });
});
