import { randomBytes } from 'node:crypto';
import { chmod, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { AppError } from '../errors.js';

const KEY_RE = /^q_[0-9a-f]{40}$/;

export class Quarantine {
  constructor(private readonly dir: string) {}

  async init(): Promise<void> {
    await mkdir(this.dir, { recursive: true, mode: 0o700 });
    await chmod(this.dir, 0o700);
  }

  private path(key: string): string {
    if (!KEY_RE.test(key)) throw new AppError('INTERNAL', 'Clé de quarantaine invalide.');
    return join(this.dir, `${key}.bin`);
  }

  async put(buffer: Buffer): Promise<string> {
    const key = `q_${randomBytes(20).toString('hex')}`;
    await writeFile(this.path(key), buffer, { mode: 0o600, flag: 'wx' });
    return key;
  }

  read(key: string): Promise<Buffer> {
    return readFile(this.path(key));
  }

  async remove(key: string): Promise<void> {
    await rm(this.path(key), { force: true });
  }

  async purgeOlderThan(hours: number): Promise<number> {
    const limit = Date.now() - hours * 3_600_000;
    let removed = 0;
    for (const name of await readdir(this.dir).catch(() => [] as string[])) {
      const full = join(this.dir, name);
      const info = await stat(full).catch(() => null);
      if (info && info.mtimeMs < limit) {
        await rm(full, { force: true });
        removed++;
      }
    }
    return removed;
  }
}
