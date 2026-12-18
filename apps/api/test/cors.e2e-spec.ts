import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module';
import { createCorsOptions } from '../src/config/cors.config';

const webOrigin = 'https://admin.example.com';
const extensionOrigin = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop';

async function createApp(allowedOrigins: string[]) {
  const moduleFixture = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  const app = moduleFixture.createNestApplication<INestApplication<App>>();
  app.enableCors(createCorsOptions(allowedOrigins));
  await app.init();
  return app;
}

function preflight(app: INestApplication<App>, origin: string) {
  return request(app.getHttpServer())
    .options('/users/me')
    .set('Origin', origin)
    .set('Access-Control-Request-Method', 'GET')
    .set('Access-Control-Request-Headers', 'authorization');
}

describe('CORS policy (e2e)', () => {
  describe('with configured origins', () => {
    let app: INestApplication<App>;

    beforeAll(async () => {
      app = await createApp([webOrigin, extensionOrigin]);
    });

    afterAll(async () => {
      await app.close();
    });

    it.each([webOrigin, extensionOrigin])(
      'allows authorization-header preflight from %s for 7200 seconds',
      async (origin) => {
        const res = await preflight(app, origin);

        expect(res.status).toBe(204);
        expect(res.headers['access-control-max-age']).toBe('7200');
        expect(res.headers['access-control-allow-origin']).toBe(origin);
        expect(res.headers['access-control-allow-credentials']).toBe('true');
        expect(res.headers['access-control-allow-methods']).toBe(
          'GET,POST,PUT,PATCH,DELETE,OPTIONS',
        );
        expect(res.headers['access-control-allow-headers']).toBe(
          'Content-Type,Authorization,x-request-id',
        );
        expect(res.headers['access-control-expose-headers']).toBe(
          'x-request-id',
        );
      },
    );

    it.each([
      'https://unlisted.example.com',
      'chrome-extension://ponmlkjihgfedcbaponmlkjihgfedcba',
    ])('does not grant an unlisted origin %s', async (origin) => {
      const res = await preflight(app, origin);

      expect(res.headers['access-control-allow-origin']).toBeUndefined();
    });

    it('requires valid credentials for a protected GET after preflight', async () => {
      const options = await preflight(app, webOrigin);
      expect(options.status).toBe(204);
      expect(options.headers['access-control-allow-origin']).toBe(webOrigin);
      expect(options.headers['access-control-max-age']).toBe('7200');

      const res = await request(app.getHttpServer())
        .get('/users/me')
        .set('Origin', webOrigin);

      expect(res.status).toBe(401);
      expect(res.headers['access-control-allow-origin']).toBe(webOrigin);
    });
  });

  describe('with an empty allowlist', () => {
    let app: INestApplication<App>;

    beforeAll(async () => {
      app = await createApp([]);
    });

    afterAll(async () => {
      await app.close();
    });

    it('does not grant access to cross-origin requests', async () => {
      const res = await preflight(app, webOrigin);

      expect(res.headers['access-control-allow-origin']).toBeUndefined();
    });
  });
});
