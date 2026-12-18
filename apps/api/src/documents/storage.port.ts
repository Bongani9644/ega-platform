import { HttpStatus } from '@nestjs/common';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { AppError } from '../common/errors';

/**
 * Port for document storage (ADR-08). The production adapter (S3-compatible object storage
 * or Azure Blob) is chosen with the hosting decision (OD-1); until then production refuses uploads.
 */
export interface StoragePort {
  readonly configured: boolean;
  put(key: string, bytes: Buffer, contentType: string): Promise<void>;
  get(key: string): Promise<Buffer>;
  remove(key: string): Promise<void>;
}

export const STORAGE_PORT = Symbol('STORAGE_PORT');

/** Storage keys are <organisation id>/<file id>. */
export const STORAGE_KEY = /^[0-9a-f-]+\/[0-9a-f-]+$/;

const notConfigured = () =>
  new AppError(HttpStatus.SERVICE_UNAVAILABLE, 'storage_not_configured', 'Document storage is not set up yet. An administrator must configure it.');

export class NotConfiguredStorage implements StoragePort {
  readonly configured = false;
  async put(): Promise<void> {
    throw notConfigured();
  }
  async get(): Promise<Buffer> {
    throw notConfigured();
  }
  async remove(): Promise<void> {
    throw notConfigured();
  }
}

/** Development only: files on the local disk. env.ts refuses this driver in staging and production. */
export class LocalDiskStorage implements StoragePort {
  readonly configured = true;
  private readonly root: string;
  constructor(root: string) {
    this.root = resolve(root);
  }
  private path(key: string) {
    if (!STORAGE_KEY.test(key)) throw new Error('invalid storage key');
    return join(this.root, key);
  }
  async put(key: string, bytes: Buffer) {
    const p = this.path(key);
    await mkdir(dirname(p), { recursive: true });
    await writeFile(p, bytes, { flag: 'wx' });
  }
  async get(key: string) {
    return readFile(this.path(key));
  }
  async remove(key: string) {
    await rm(this.path(key), { force: true });
  }
}

/** Tests. */
export class InMemoryStorage implements StoragePort {
  readonly configured = true;
  readonly objects = new Map<string, Buffer>();
  async put(key: string, bytes: Buffer) {
    // Same key rule as real storage, so tests catch keys that storage would refuse.
    if (!STORAGE_KEY.test(key)) throw new Error('invalid storage key');
    this.objects.set(key, Buffer.from(bytes));
  }
  async get(key: string) {
    const b = this.objects.get(key);
    if (!b) throw new Error('not found');
    return b;
  }
  async remove(key: string) {
    this.objects.delete(key);
  }
}
