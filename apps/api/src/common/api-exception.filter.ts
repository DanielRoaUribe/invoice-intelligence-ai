import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';

const SENSITIVE_STACK_FRAME_PATTERN =
  /(?:password|passwd|secret|tokens?|authorization|bearer|credentials?|jwt|access[_ -]?token|refresh[_ -]?token|client[_ -]?secret|api[_ -]?key|private[_ -]?key)|[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}|(?:https?|postgres(?:ql)?):\/\//i;

function safeExceptionName(exception: unknown): string {
  const name = exception instanceof Error ? exception.name : 'UnknownError';
  return /^[A-Za-z][A-Za-z0-9_.-]{0,79}$/.test(name) ? name : 'Error';
}

function stackFrames(exception: unknown): string | undefined {
  if (!(exception instanceof Error) || typeof exception.stack !== 'string') {
    return undefined;
  }
  const frames = exception.stack
    .split('\n')
    .slice(1)
    .filter(
      (line) =>
        /^\s+at\s/.test(line) &&
        !SENSITIVE_STACK_FRAME_PATTERN.test(line),
    )
    .slice(0, 30);
  return frames.length > 0 ? frames.join('\n') : undefined;
}

function routeName(request: Request): string {
  const route = request.route?.path;
  return typeof route === 'string' &&
    /^[A-Za-z0-9_/:.-]{1,160}$/.test(route)
    ? route
    : 'unmatched';
}

function errorCode(status: number): string {
  switch (status) {
    case 400:
      return 'BAD_REQUEST';
    case 401:
      return 'UNAUTHORIZED';
    case 403:
      return 'FORBIDDEN';
    case 404:
      return 'NOT_FOUND';
    case 409:
      return 'CONFLICT';
    default:
      return status >= 500 ? 'INTERNAL_SERVER_ERROR' : 'HTTP_ERROR';
  }
}

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(ApiExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const context = host.switchToHttp();
    const response = context.getResponse<Response>();
    const request = context.getRequest<Request>();
    const status =
      exception instanceof HttpException ? exception.getStatus() : 500;
    if (status >= 500) {
      const method = /^[A-Z]{1,12}$/.test(request.method)
        ? request.method
        : 'UNKNOWN';
      this.logger.error(
        `Unexpected HTTP ${status} exception (${safeExceptionName(exception)}) [${method} ${routeName(request)}]`,
        stackFrames(exception),
      );
    }
    const rawResponse =
      exception instanceof HttpException ? exception.getResponse() : null;
    const responseMessage =
      typeof rawResponse === 'object' &&
      rawResponse !== null &&
      'message' in rawResponse
        ? rawResponse.message
        : undefined;
    const responseCode =
      typeof rawResponse === 'object' &&
      rawResponse !== null &&
      'code' in rawResponse
        ? rawResponse.code
        : undefined;
    const validationMessages = Array.isArray(responseMessage)
      ? responseMessage.filter(
          (message): message is string => typeof message === 'string',
        )
      : undefined;
    const code =
      typeof responseCode === 'string'
        ? responseCode
        : validationMessages
          ? 'VALIDATION_ERROR'
          : errorCode(status);
    const message =
      status >= 500
        ? 'An unexpected server error occurred.'
        : typeof responseMessage === 'string'
          ? responseMessage
          : validationMessages
            ? 'Request validation failed.'
            : typeof rawResponse === 'string'
              ? rawResponse
              : 'The request could not be completed.';

    response.status(status).json({
      statusCode: status,
      code,
      message,
      ...(validationMessages ? { details: validationMessages } : {}),
      timestamp: new Date().toISOString(),
      path: request.path,
    });
  }
}
