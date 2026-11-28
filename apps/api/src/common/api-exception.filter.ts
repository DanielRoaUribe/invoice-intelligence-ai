import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
} from '@nestjs/common';
import type { Request, Response } from 'express';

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
  catch(exception: unknown, host: ArgumentsHost): void {
    const context = host.switchToHttp();
    const response = context.getResponse<Response>();
    const request = context.getRequest<Request>();
    const status =
      exception instanceof HttpException ? exception.getStatus() : 500;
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
