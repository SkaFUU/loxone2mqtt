import { randomBytes } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { errText, logger } from './log.ts';

const log = logger('storage');

export class StorageError extends Error {
  readonly dir: string;
  constructor(dir: string, reason: string) {
    super(`The data folder ${dir} cannot be written: ${reason}`);
    this.dir = dir;
  }
}

/** Checked at start, so that a missing right is reported before anything is lost. */
export function checkWritable(dir: string): void {
  try {
    fs.mkdirSync(dir, { recursive: true });
    const probe = path.join(dir, `.write-test-${randomBytes(4).toString('hex')}`);
    fs.writeFileSync(probe, 'ok');
    fs.unlinkSync(probe);
  } catch (e) {
    throw new StorageError(dir, errText(e));
  }
}

/** A JSON file that is replaced in one step and keeps the previous version as a safety copy. */
export class JsonFile<T extends object> {
  readonly file: string;
  data: T;
  private readonly secret: boolean;

  constructor(file: string, defaults: T, secret = false) {
    this.file = file;
    this.secret = secret;
    this.data = this.read(file, defaults) ?? this.read(file + '.bak', defaults) ?? defaults;
  }

  private read(file: string, defaults: T): T | null {
    let raw: string;
    try { raw = fs.readFileSync(file, 'utf8'); } catch { return null; }
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') throw new Error('not an object');
      return { ...defaults, ...(parsed as T) };
    } catch (e) {
      log.error(`${path.basename(file)} is damaged (${errText(e)}), using the safety copy`);
      return null;
    }
  }

  save(): void {
    const tmp = `${this.file}.tmp`;
    const fd = fs.openSync(tmp, 'w', this.secret ? 0o600 : 0o644);
    try {
      fs.writeFileSync(fd, JSON.stringify(this.data, null, 1));
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    try { fs.copyFileSync(this.file, this.file + '.bak'); } catch { /* first save */ }
    fs.renameSync(tmp, this.file);
  }
}
