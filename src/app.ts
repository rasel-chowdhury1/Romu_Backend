/* eslint-disable no-undef */
/* eslint-disable no-unused-vars */
/* eslint-disable @typescript-eslint/no-unused-vars */
/* eslint-disable @typescript-eslint/no-explicit-any */
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { Application, Request, Response, NextFunction } from 'express';
import rateLimit from 'express-rate-limit';

import router from './app/routes';
import notFound from './app/middleware/notfound';
import globalErrorHandler from './app/middleware/globalErrorhandler';
import serverHomePage from './app/helpers/serverHomePage';
import monitorAuth from './app/middleware/monitorAuth';
import { logErrorHandler, logHttpRequests } from './app/utils/logger';
import path from 'path';
import fs from 'fs';
import { limiter } from './app/utils/limiter';
import config from './app/config';
import mongoose from 'mongoose';

const app: Application = express();

// Behind a reverse proxy, req.ip (and so per-IP rate limits) needs this.
if (config.trust_proxy !== undefined) {
  app.set('trust proxy', config.trust_proxy);
}

/* Load balancer / container health check: before the rate limiter, no auth,
   no details */
app.get('/health', (_req: Request, res: Response) => {
  const dbUp = mongoose.connection.readyState === 1;
  res.status(dbUp ? 200 : 503).json({ status: dbUp ? 'ok' : 'unavailable' });
});

/* ---------- Core middlewares ---------- */
app.use(express.static('public'));

// Local storage driver (dev/tests): serve uploaded media. Keys are unique,
// so files can be cached forever. In production use STORAGE_DRIVER=s3.
if (config.storage.driver === 'local') {
  app.use('/media', express.static(config.storage.uploadDir, { maxAge: '365d', immutable: true }));
}

app.use(express.urlencoded({ extended: true }));

app.use(express.json());
app.use(cookieParser());



// app.use(
//   cors({
//     origin: true,
//     credentials: true,
//     methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS']
//   }),
// );


const allowedOrigins = [
  "*",
];

// Environment check
const isProduction = process.env.NODE_ENV === "production";

app.use(
  cors({
    origin: function (origin, callback) {
      if (!origin) return callback(null, true); // Postman, mobile app ইত্যাদির জন্য
      if (isProduction) {
        // প্রোডাকশন মোডে শুধু allowedOrigins থেকে অনুমোদন
        if (allowedOrigins.includes(origin)) {
          callback(null, true);
        } else {
          callback(new Error("Not allowed by CORS"));
        }
      } else {
        // ডেভেলপমেন্টে সব ডোমেইন থেকে access
        callback(null, true);
      }
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"],
  })
);


app.use(logHttpRequests);



app.use(limiter.rootlimiter); // 👈 root limiter


/* ---------- Routes ---------- */
app.use('/api/v1', router);

/* Dashboard (HTML), behind HTTP Basic auth */
app.get('/', monitorAuth, async (_req: Request, res: Response) => {
  const htmlContent = await serverHomePage();
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(htmlContent);
});


/* ---------- Error handling ---------- */
// Error handler middleware
app.use(logErrorHandler);

// Global error handler
app.use(globalErrorHandler);

app.use(notFound);           // 404 -> next(err) -> globalErrorHandler

export default app;
