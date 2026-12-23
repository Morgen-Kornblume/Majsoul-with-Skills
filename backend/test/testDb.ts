import mysql from 'mysql2/promise';
import { Database, dbConfigFromEnv, type DbConfig } from '../src/db';

export interface TestDbOptions {
  host?: string;
  port?: number;
  user?: string;
  password?: string;
}

export function testDbTarget(): Required<TestDbOptions> {
  return {
    host: process.env.TEST_DB_HOST || '127.0.0.1',
    port: Number(process.env.TEST_DB_PORT || 3307),
    user: process.env.TEST_DB_ROOT_USER || 'root',
    password: process.env.TEST_DB_ROOT_PASSWORD || 'majsoul_root',
  };
}

/**
 * Drops and recreates a dedicated test database, then returns an initialized Database.
 * Requires the compose `db` service (MySQL exposed on 127.0.0.1:3307 by default).
 */
export async function createTestDatabase(name: string): Promise<Database> {
  if (!/^[a-z0-9_]+$/.test(name)) throw new Error(`Invalid test database name: ${name}`);
  const target = testDbTarget();
  const admin = await mysql.createConnection({
    host: target.host,
    port: target.port,
    user: target.user,
    password: target.password,
    multipleStatements: false,
  });
  try {
    await admin.query(`DROP DATABASE IF EXISTS \`${name}\``);
    await admin.query(`CREATE DATABASE \`${name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  } finally {
    await admin.end();
  }
  const config: DbConfig = dbConfigFromEnv({
    host: target.host,
    port: target.port,
    user: target.user,
    password: target.password,
    database: name,
    waitRetries: 5,
    waitDelayMs: 200,
  });
  const db = new Database(config);
  await db.init();
  return db;
}

export async function dropTestDatabase(name: string): Promise<void> {
  if (!/^[a-z0-9_]+$/.test(name)) return;
  const target = testDbTarget();
  const admin = await mysql.createConnection({
    host: target.host,
    port: target.port,
    user: target.user,
    password: target.password,
  });
  try {
    await admin.query(`DROP DATABASE IF EXISTS \`${name}\``);
  } finally {
    await admin.end();
  }
}
