import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import express from 'express';

export interface TestContext {
  baseUrl: string;
  dbPath: string;
  server: http.Server;
  db: typeof import('../../server/db.ts').db;
  dbHelpers: {
    hashPassword: typeof import('../../server/db.ts').hashPassword;
    verifyPassword: typeof import('../../server/db.ts').verifyPassword;
    daysFromNow: typeof import('../../server/db.ts').daysFromNow;
  };
  aiEngine: typeof import('../../server/ai-engine.ts');
  aiDb: typeof import('../../server/ai-db.ts');
  aiGemini: typeof import('../../server/ai-gemini.ts');
  request: (
    apiPath: string,
    options?: {
      method?: string;
      token?: string;
      body?: unknown;
      headers?: Record<string, string>;
    }
  ) => Promise<{ status: number; data: any; headers: Headers }>;
  login: (email: string, password: string) => Promise<{ token: string; user: any }>;
  cleanup: () => Promise<void>;
}

/**
 * Boots an isolated MedTrust Express API instance backed by a brand-new temporary
 * SQLite database inside os.tmpdir(). Never touches medtrust.db in the workspace.
 * Always call `await ctx.cleanup()` in afterAll() to close handles and remove temp files.
 */
export async function createIsolatedTestServer(options?: {
  envOverrides?: Record<string, string | undefined>;
}): Promise<TestContext> {
  const tmpDir = os.tmpdir();
  const uniqueName = `medtrust-test-${process.pid}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.db`;
  const dbPath = path.join(tmpDir, uniqueName);
  const prodDbPath = path.resolve(process.cwd(), 'medtrust.db');

  // Hard safety guard: refuse to ever point tests at the workspace database
  if (path.resolve(dbPath) === prodDbPath || !path.resolve(dbPath).startsWith(path.resolve(tmpDir) + path.sep)) {
    throw new Error(`Unsafe test database path rejected: ${dbPath}`);
  }

  const prevEnv = {
    MEDTRUST_DB_PATH: process.env.MEDTRUST_DB_PATH,
    MEDTRUST_ADMIN_PASSWORD: process.env.MEDTRUST_ADMIN_PASSWORD,
    MEDTRUST_REVIEWER_PASSWORD: process.env.MEDTRUST_REVIEWER_PASSWORD,
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
  };

  process.env.MEDTRUST_DB_PATH = dbPath;
  delete process.env.MEDTRUST_ADMIN_PASSWORD;
  delete process.env.MEDTRUST_REVIEWER_PASSWORD;
  delete process.env.GEMINI_API_KEY;

  if (options?.envOverrides) {
    for (const [k, v] of Object.entries(options.envOverrides)) {
      if (v === undefined) {
        delete process.env[k];
      } else {
        process.env[k] = v;
      }
    }
  }

  const dbMod = await import('../../server/db.ts');
  // Runtime isolation assertion: confirm better-sqlite3 opened our exact temp DB, never medtrust.db
  const openedDbPath = path.resolve(dbMod.db.name);
  if (openedDbPath !== path.resolve(dbPath) || openedDbPath === prodDbPath) {
    throw new Error(
      `CRITICAL ISOLATION VIOLATION: expected isolated temp DB (${dbPath}), but server/db.ts opened (${openedDbPath}). Never import server/db.ts at the top level of test files.`
    );
  }

  const aiDbMod = await import('../../server/ai-db.ts');
  const aiEngineMod = await import('../../server/ai-engine.ts');
  const aiGeminiMod = await import('../../server/ai-gemini.ts');
  const routesMod = await import('../../server/routes.ts');
  const aiRoutesMod = await import('../../server/ai-routes.ts');

  dbMod.initSchema();
  dbMod.seedDemoData();
  aiDbMod.initAiSchema();
  aiEngineMod.invalidateAiCache();

  const app = express();
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
    next();
  });
  app.use(express.json({ limit: '4mb' }));
  app.use('/api/ai', aiRoutesMod.createAiRouter());
  app.use('/api', routesMod.createApiRouter());

  const server = http.createServer(app);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });

  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('Failed to bind ephemeral test port');
  }
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const request: TestContext['request'] = async (apiPath, opts = {}) => {
    const headers: Record<string, string> = {
      ...(opts.headers || {}),
    };
    if (opts.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    if (opts.token) {
      headers['Authorization'] = `Bearer ${opts.token}`;
    }

    const res = await fetch(`${baseUrl}${apiPath}`, {
      method: opts.method || 'GET',
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });

    const text = await res.text();
    let data: any = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
    return { status: res.status, data, headers: res.headers };
  };

  const login: TestContext['login'] = async (email, password) => {
    const res = await request('/api/auth/login', {
      method: 'POST',
      body: { email, password },
    });
    if (res.status !== 200 || !res.data?.token) {
      throw new Error(`Test login failed for ${email} (status ${res.status}): ${JSON.stringify(res.data)}`);
    }
    return { token: res.data.token, user: res.data.user };
  };

  const cleanup = async () => {
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
    try {
      dbMod.db.close();
    } catch {
      // already closed
    }
    for (const suffix of ['', '-wal', '-shm']) {
      const f = `${dbPath}${suffix}`;
      if (fs.existsSync(f)) {
        try {
          fs.unlinkSync(f);
        } catch {
          // ignore cleanup race
        }
      }
    }
    // Restore environment variables
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  };

  return {
    baseUrl,
    dbPath,
    server,
    db: dbMod.db,
    dbHelpers: {
      hashPassword: dbMod.hashPassword,
      verifyPassword: dbMod.verifyPassword,
      daysFromNow: dbMod.daysFromNow,
    },
    aiEngine: aiEngineMod,
    aiDb: aiDbMod,
    aiGemini: aiGeminiMod,
    request,
    login,
    cleanup,
  };
}
