import type { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule, type OpenAPIObject } from '@nestjs/swagger';
import { cleanupOpenApiDoc } from 'nestjs-zod';
import { AppModule, type AppDependencies } from './app.module';

export async function createApp(deps: AppDependencies): Promise<INestApplication> {
  const app = await NestFactory.create(AppModule.register(deps), { logger: deps.env.NODE_ENV === 'test' ? false : undefined });
  app.enableCors({
    origin: deps.env.CORS_ORIGINS.split(',').map((o) => o.trim()),
    allowedHeaders: ['Authorization', 'Content-Type', 'X-Org-Id', 'X-Request-Id'],
  });
  const http = app.getHttpAdapter().getInstance();
  http.disable('x-powered-by');
  if (deps.env.TRUST_PROXY) http.set('trust proxy', 1);
  // The API serves JSON and files only: nothing may frame it, sniff types or be cached by shared caches.
  http.use((req: { path: string }, res: { setHeader(k: string, v: string): void }, next: () => void) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-site');
    if (!req.path.startsWith('/docs')) res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
    if (!req.path.startsWith('/v1/public/') && !req.path.startsWith('/docs')) res.setHeader('Cache-Control', 'no-store');
    if (deps.env.NODE_ENV === 'production' || deps.env.NODE_ENV === 'staging') res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    next();
  });
  return app;
}

export function buildOpenApi(app: INestApplication): OpenAPIObject {
  const config = new DocumentBuilder()
    .setTitle('EGA Connect API')
    .setDescription('Enterprise Growth Alliance digital ecosystem. Send X-Org-Id to act inside an organisation workspace.')
    .setVersion('0.1.0')
    .addBearerAuth()
    .build();
  return cleanupOpenApiDoc(SwaggerModule.createDocument(app, config));
}
