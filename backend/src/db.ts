import mysql, { type Pool, type PoolConnection, type ResultSetHeader, type RowDataPacket } from 'mysql2/promise';

export interface DbConfig {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
  connectionLimit: number;
  waitRetries: number;
  waitDelayMs: number;
}

export function dbConfigFromEnv(overrides: Partial<DbConfig> = {}): DbConfig {
  return {
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'majsoul',
    password: process.env.DB_PASSWORD || 'majsoul_pass',
    database: process.env.DB_NAME || 'majsoul_skills',
    connectionLimit: Number(process.env.DB_CONNECTION_LIMIT || 10),
    waitRetries: Number(process.env.DB_WAIT_RETRIES || 40),
    waitDelayMs: Number(process.env.DB_WAIT_DELAY_MS || 1000),
    ...overrides,
  };
}

export const SCHEMA_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS users (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    username VARCHAR(32) NOT NULL,
    nickname VARCHAR(32) NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    role ENUM('user', 'admin') NOT NULL DEFAULT 'user',
    is_guest TINYINT(1) NOT NULL DEFAULT 0,
    created_at DATETIME(3) NOT NULL,
    last_login_at DATETIME(3) NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uq_users_username (username)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS sessions (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    user_id BIGINT UNSIGNED NOT NULL,
    token_hash CHAR(64) NOT NULL,
    created_at DATETIME(3) NOT NULL,
    last_seen_at DATETIME(3) NOT NULL,
    expires_at DATETIME(3) NOT NULL,
    revoked_at DATETIME(3) NULL,
    ip VARCHAR(64) NULL,
    user_agent VARCHAR(255) NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uq_sessions_token (token_hash),
    KEY idx_sessions_user (user_id),
    CONSTRAINT fk_sessions_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS behavior_logs (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    user_id BIGINT UNSIGNED NULL,
    username VARCHAR(64) NULL,
    action VARCHAR(64) NOT NULL,
    detail TEXT NULL,
    ip VARCHAR(64) NULL,
    user_agent VARCHAR(255) NULL,
    created_at DATETIME(3) NOT NULL,
    PRIMARY KEY (id),
    KEY idx_behavior_user_time (user_id, created_at),
    KEY idx_behavior_action_time (action, created_at),
    KEY idx_behavior_time (created_at),
    CONSTRAINT fk_behavior_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE SET NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS matches (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    room_code VARCHAR(16) NOT NULL,
    player_count TINYINT NOT NULL,
    match_length VARCHAR(12) NOT NULL,
    skill_mode TINYINT(1) NOT NULL DEFAULT 0,
    started_at DATETIME(3) NOT NULL,
    ended_at DATETIME(3) NOT NULL,
    final_round_label VARCHAR(16) NULL,
    end_reason_code VARCHAR(32) NULL,
    end_reason VARCHAR(128) NULL,
    rounds_played INT NOT NULL DEFAULT 0,
    event_count INT NOT NULL DEFAULT 0,
    final_result_json LONGTEXT NOT NULL,
    PRIMARY KEY (id),
    KEY idx_matches_ended (ended_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS match_players (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    match_id BIGINT UNSIGNED NOT NULL,
    seat TINYINT NOT NULL,
    user_id BIGINT UNSIGNED NULL,
    name VARCHAR(64) NOT NULL,
    is_bot TINYINT(1) NOT NULL DEFAULT 0,
    points INT NOT NULL,
    rank_no TINYINT NOT NULL,
    uma DOUBLE NOT NULL,
    final_score DOUBLE NOT NULL,
    PRIMARY KEY (id),
    KEY idx_match_players_user (user_id, match_id),
    KEY idx_match_players_match (match_id),
    CONSTRAINT fk_match_players_match FOREIGN KEY (match_id) REFERENCES matches (id) ON DELETE CASCADE,
    CONSTRAINT fk_match_players_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE SET NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS match_events (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    match_id BIGINT UNSIGNED NOT NULL,
    seq INT NOT NULL,
    round_wind TINYINT NULL,
    hand_number TINYINT NULL,
    honba SMALLINT NULL,
    event_type VARCHAR(40) NOT NULL,
    seat TINYINT NULL,
    summary VARCHAR(255) NOT NULL,
    payload_json LONGTEXT NULL,
    created_at DATETIME(3) NOT NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uq_match_events_seq (match_id, seq),
    KEY idx_match_events_match (match_id),
    CONSTRAINT fk_match_events_match FOREIGN KEY (match_id) REFERENCES matches (id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS match_replay_frames (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    match_id BIGINT UNSIGNED NOT NULL,
    seq INT NOT NULL,
    frame_type VARCHAR(40) NOT NULL,
    snapshot_json LONGTEXT NOT NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uq_replay_frame_seq (match_id, seq),
    KEY idx_replay_frames_match (match_id),
    CONSTRAINT fk_replay_frames_match FOREIGN KEY (match_id) REFERENCES matches (id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
];

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class Database {
  readonly pool: Pool;
  readonly config: DbConfig;

  constructor(config: DbConfig) {
    this.config = config;
    this.pool = mysql.createPool({
      host: config.host,
      port: config.port,
      user: config.user,
      password: config.password,
      database: config.database,
      waitForConnections: true,
      connectionLimit: config.connectionLimit,
      queueLimit: 0,
      timezone: 'Z',
      charset: 'utf8mb4',
      supportBigNumbers: true,
      // MySQL 8.4 defaults to caching_sha2_password; allow key retrieval for local connections without TLS.
      allowPublicKeyRetrieval: true,
    });
  }

  async init(): Promise<void> {
    let lastError: unknown = null;
    for (let attempt = 0; attempt <= this.config.waitRetries; attempt++) {
      try {
        const conn = await this.pool.getConnection();
        conn.release();
        lastError = null;
        break;
      } catch (err) {
        lastError = err;
        if (attempt < this.config.waitRetries) {
          await sleep(this.config.waitDelayMs);
        }
      }
    }
    if (lastError) throw lastError;
    for (const stmt of SCHEMA_STATEMENTS) {
      await this.pool.query(stmt);
    }
    const [skillModeCols] = await this.pool.query<RowDataPacket[]>(
      "SHOW COLUMNS FROM matches LIKE 'skill_mode'",
    );
    if (skillModeCols.length === 0) {
      await this.pool.query(
        "ALTER TABLE matches ADD COLUMN skill_mode TINYINT(1) NOT NULL DEFAULT 0 AFTER match_length",
      );
    }
  }

  async ping(): Promise<void> {
    await this.pool.query('SELECT 1');
  }

  async query<T extends RowDataPacket[] = RowDataPacket[]>(sql: string, params: unknown[] = []): Promise<T> {
    const [rows] = await this.pool.query<T>(sql, params);
    return rows;
  }

  async execute(sql: string, params: unknown[] = []): Promise<ResultSetHeader> {
    // mysql2's execute typings are overly narrow for generic parameter arrays.
    const [res] = await this.pool.execute<ResultSetHeader>(sql, params as never[]);
    return res;
  }

  async transaction<T>(fn: (conn: PoolConnection) => Promise<T>): Promise<T> {
    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      const out = await fn(conn);
      await conn.commit();
      return out;
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}
