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
  app.getHttpAdapter().getInstance().disable('x-powered-by');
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
