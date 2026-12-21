import express, { Application } from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { healthRouter } from './modules/health/health.router';
import { authRouter } from './modules/auth/auth.router';
import { projectRouter } from './modules/projects/project.router';
import { feedbackRouter } from './modules/feedback/feedback.router';
import { csrfProtection, getAllowedOrigin, isAllowedOrigin } from './middleware/csrf.middleware';
import { securityHeaders } from './middleware/securityHeaders.middleware';
import {
  globalErrorHandler,
  notFoundHandler,
} from './middleware/error.middleware';
import { validateJwtConfig } from './utils/jwt';
import { validateWorkerControlConfig } from './modules/sandbox/workerControlClient';
import { previewGatewayRouter } from './modules/sandbox/previewGateway.middleware';

// Fail fast on startup if security config is missing or malformed
getAllowedOrigin();
if (process.env.NODE_ENV !== 'test') {
  validateJwtConfig();
  validateWorkerControlConfig();
}

export const app: Application = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');

// 0. Dedicated Preview Gateway Data Plane
// Mounted BEFORE securityHeaders and express.json() to allow framing and preserve body streams
app.use('/preview', previewGatewayRouter);
app.use('/api/preview', previewGatewayRouter);

app.use(securityHeaders);

// 1. Credentialed CORS locked to our validated frontend origin
app.use(
  cors({
    origin: (requestOrigin, callback) => {
      if (!requestOrigin || isAllowedOrigin(requestOrigin)) {
        callback(null, true);
        return;
      }
      callback(null, false);
    },
    credentials: true,
  })
);

// 2. Cookie parsing + JSON-only body parsing (1mb ceiling for large source files)
app.use(cookieParser());
app.use(express.json({ limit: '1mb' }));

// 3. Defense-in-depth Origin/Referer validation for state-changing requests
app.use(csrfProtection);

// 4. Feature routes
app.use('/api/health', healthRouter);
app.use('/api/auth', authRouter);
app.use('/api/projects', projectRouter);
app.use('/api/feedback', feedbackRouter);

// 5. Fallback 404 & centralized error middleware (must stay last)
app.use(notFoundHandler);
app.use(globalErrorHandler);
