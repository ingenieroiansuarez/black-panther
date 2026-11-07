import { ArgumentsHost, Catch, HttpException, type ExceptionFilter } from "@nestjs/common";
import type { Response } from "express";
import type { Logger } from "../platform/logger";
import { ApiError, toEnvelope } from "./errors";
import { correlationIdOf } from "./request-context";

/** Every error leaves the API as a docs/06 envelope. */
@Catch()
export class ErrorEnvelopeFilter implements ExceptionFilter {
  constructor(private readonly logger: Logger) {}

  catch(exception: unknown, host: ArgumentsHost) {
    const http = host.switchToHttp();
    const res = http.getResponse<Response>();
    const correlationId = correlationIdOf(res);
    let e = exception;
    if (exception instanceof HttpException) {
      // Framework errors: unknown route, malformed JSON. Map them to stable codes.
      const status = exception.getStatus();
      e =
        status === 404
          ? new ApiError("RESOURCE_NOT_FOUND", "No such resource")
          : status < 500
            ? new ApiError("VALIDATION_FAILED", "The request could not be read")
            : exception;
    }
    const { status, body } = toEnvelope(e, correlationId);
    if (status >= 500) {
      // The name only: a message or stack can carry SQL parameters or personal data.
      this.logger.error("unhandled error", {
        correlationId,
        error: (exception as Error)?.name ?? typeof exception,
      });
    }
    res.status(status).json(body);
  }
}
