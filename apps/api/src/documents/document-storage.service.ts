import { Injectable } from '@nestjs/common';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, rename, rm, stat, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function invoiceUploadRoot(): string {
  const configuredDirectory = process.env.INVOICE_UPLOAD_DIR?.trim();
  if (process.env.NODE_ENV === 'production' && !configuredDirectory) {
    throw new Error('INVOICE_UPLOAD_DIR is required in production.');
  }
  return resolve(
    configuredDirectory || join(process.cwd(), 'var', 'invoice-uploads'),
  );
}

@Injectable()
export class DocumentStorageService {
  private readonly rootDirectory = invoiceUploadRoot();
  private readonly stagingRoot = join(this.rootDirectory, '.staging');
  private readonly filesRoot = join(this.rootDirectory, 'files');

  createUploadId(): string {
    return randomUUID();
  }

  stagingDirectory(uploadId: string): string {
    this.assertUuid(uploadId);
    return join(this.stagingRoot, uploadId);
  }

  storedFilePath(storageKey: string): string {
    this.assertUuid(storageKey);
    return join(this.filesRoot, storageKey);
  }

  async persistStagedFile(
    stagedPath: string,
    storageKey: string,
  ): Promise<void> {
    await mkdir(this.filesRoot, { recursive: true });
    await rename(stagedPath, this.storedFilePath(storageKey));
  }

  async prepareStagingDirectory(uploadId: string): Promise<void> {
    await mkdir(this.stagingDirectory(uploadId), { recursive: true });
  }

  async removeStagingDirectory(uploadId: string): Promise<void> {
    await rm(this.stagingDirectory(uploadId), { recursive: true, force: true });
  }

  async removeStoredFile(storageKey: string): Promise<void> {
    try {
      await unlink(this.storedFilePath(storageKey));
    } catch (error) {
      if (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        error.code === 'ENOENT'
      ) {
        return;
      }
      throw error;
    }
  }

  async readStoredFile(
    storageKey: string,
    maximumBytes: number,
  ): Promise<Buffer> {
    const filePath = this.storedFilePath(storageKey);
    const details = await stat(filePath);
    if (!details.isFile() || details.size > maximumBytes) {
      throw new Error('Stored document is unavailable.');
    }
    return readFile(filePath);
  }

  async storedFileSize(storageKey: string): Promise<number> {
    const details = await stat(this.storedFilePath(storageKey));
    if (!details.isFile()) {
      throw new Error('Stored document is unavailable.');
    }
    return details.size;
  }

  async storedFileExists(storageKey: string): Promise<boolean> {
    try {
      await this.storedFileSize(storageKey);
      return true;
    } catch (error) {
      if (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        error.code === 'ENOENT'
      ) {
        return false;
      }
      throw error;
    }
  }

  openStoredFile(storageKey: string) {
    return createReadStream(this.storedFilePath(storageKey));
  }

  private assertUuid(value: string): void {
    if (!UUID_PATTERN.test(value)) {
      throw new Error('Invalid internal document storage key.');
    }
  }
}
