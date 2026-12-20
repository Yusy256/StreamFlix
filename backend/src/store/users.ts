import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

export interface StoredUser {
  id: string;
  email: string;
  displayName: string;
  passwordHash: string;
  role: 'user' | 'admin';
  createdAt: string;
}

export class UserStore {
  private readonly filePath: string;
  private usersByEmail = new Map<string, StoredUser>();
  private usersById = new Map<string, StoredUser>();
  private revokedRefreshJtis = new Map<string, number>();

  constructor(dataDir: string) {
    fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    this.filePath = path.resolve(dataDir, 'users.json');
    if (!this.filePath.startsWith(path.resolve(dataDir) + path.sep)) {
      throw new Error('Invalid DATA_DIR path.');
    }
    this.load();
  }

  private load(): void {
    if (!fs.existsSync(this.filePath)) return;
    try {
      const raw = fs.readFileSync(this.filePath, 'utf8');
      const list = JSON.parse(raw) as StoredUser[];
      if (!Array.isArray(list)) return;
      for (const user of list) {
        if (user?.id && user?.email && user?.passwordHash) {
          this.usersByEmail.set(user.email.toLowerCase(), user);
          this.usersById.set(user.id, user);
        }
      }
    } catch {
      // Corrupt file is ignored safely rather than crashing startup
    }
  }

  private persist(): void {
    const tmp = `${this.filePath}.tmp`;
    const list = Array.from(this.usersById.values());
    fs.writeFileSync(tmp, JSON.stringify(list, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.filePath);
  }

  findByEmail(email: string): StoredUser | null {
    return this.usersByEmail.get(email.trim().toLowerCase()) ?? null;
  }

  findById(id: string): StoredUser | null {
    return this.usersById.get(id) ?? null;
  }

  create(params: { email: string; displayName: string; passwordHash: string }): StoredUser {
    const normalizedEmail = params.email.trim().toLowerCase();
    if (this.usersByEmail.has(normalizedEmail)) {
      throw new Error('EMAIL_EXISTS');
    }
    const user: StoredUser = {
      id: crypto.randomUUID(),
      email: normalizedEmail,
      displayName: params.displayName.trim().slice(0, 80) || 'Movie Room User',
      passwordHash: params.passwordHash,
      role: this.usersById.size === 0 ? 'admin' : 'user',
      createdAt: new Date().toISOString(),
    };
    this.usersByEmail.set(normalizedEmail, user);
    this.usersById.set(user.id, user);
    this.persist();
    return user;
  }

  revokeRefreshToken(jti: string, expSec: number): void {
    this.pruneRevocations();
    this.revokedRefreshJtis.set(jti, expSec);
  }

  isRefreshTokenRevoked(jti: string): boolean {
    this.pruneRevocations();
    return this.revokedRefreshJtis.has(jti);
  }

  private pruneRevocations(): void {
    const nowSec = Math.floor(Date.now() / 1000);
    for (const [jti, exp] of this.revokedRefreshJtis.entries()) {
      if (exp <= nowSec) this.revokedRefreshJtis.delete(jti);
    }
  }
}
