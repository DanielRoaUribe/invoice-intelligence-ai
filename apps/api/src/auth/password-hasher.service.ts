import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { Injectable } from '@nestjs/common';

const KEY_LENGTH = 64;
const COST = 32_768;
const BLOCK_SIZE = 8;
const PARALLELIZATION = 1;
const MAX_MEMORY = 64 * 1024 * 1024;
const SALT_LENGTH = 16;

@Injectable()
export class PasswordHasher {
  async hash(password: string): Promise<string> {
    if (password.length < 12 || password.length > 128) {
      throw new TypeError('Password length must be between 12 and 128 characters.');
    }

    const salt = randomBytes(SALT_LENGTH);
    const derivedKey = await this.derive(password, salt);
    return [
      'scrypt',
      COST,
      BLOCK_SIZE,
      PARALLELIZATION,
      salt.toString('base64url'),
      derivedKey.toString('base64url'),
    ].join('$');
  }

  async verify(password: string, encodedHash: string): Promise<boolean> {
    const [algorithm, cost, blockSize, parallelization, saltText, keyText, extra] =
      encodedHash.split('$');
    if (
      algorithm !== 'scrypt' ||
      cost !== String(COST) ||
      blockSize !== String(BLOCK_SIZE) ||
      parallelization !== String(PARALLELIZATION) ||
      !saltText ||
      !keyText ||
      extra !== undefined ||
      !/^[A-Za-z0-9_-]+$/.test(saltText) ||
      !/^[A-Za-z0-9_-]+$/.test(keyText)
    ) {
      return false;
    }

    const salt = Buffer.from(saltText, 'base64url');
    const expectedKey = Buffer.from(keyText, 'base64url');
    if (salt.length !== SALT_LENGTH || expectedKey.length !== KEY_LENGTH) {
      return false;
    }

    const actualKey = await this.derive(password, salt);
    return timingSafeEqual(actualKey, expectedKey);
  }

  private derive(password: string, salt: Buffer): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      scryptCallback(
        password,
        salt,
        KEY_LENGTH,
        {
          N: COST,
          r: BLOCK_SIZE,
          p: PARALLELIZATION,
          maxmem: MAX_MEMORY,
        },
        (error, derivedKey) => {
          if (error) {
            reject(error);
            return;
          }
          resolve(derivedKey);
        },
      );
    });
  }
}
