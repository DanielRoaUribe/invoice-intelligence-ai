import { Injectable } from '@nestjs/common';
import { SignJWT, jwtVerify } from 'jose';

const TOKEN_ISSUER = 'invoice-intelligence-api';
const TOKEN_AUDIENCE = 'invoice-intelligence-client';
const TOKEN_LIFETIME_SECONDS = 900;

@Injectable()
export class JwtTokenService {
  private readonly secret: Uint8Array;

  constructor() {
    const secret = process.env.JWT_SECRET;
    if (
      !secret ||
      Buffer.byteLength(secret, 'utf8') < 32 ||
      secret.startsWith('REPLACE_')
    ) {
      throw new Error(
        'JWT_SECRET must be configured with at least 32 random bytes.',
      );
    }
    this.secret = new TextEncoder().encode(secret);
  }

  async issue(userId: string): Promise<string> {
    return new SignJWT({})
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject(userId)
      .setIssuer(TOKEN_ISSUER)
      .setAudience(TOKEN_AUDIENCE)
      .setIssuedAt()
      .setExpirationTime(`${TOKEN_LIFETIME_SECONDS}s`)
      .sign(this.secret);
  }

  async verify(token: string): Promise<string> {
    const { payload } = await jwtVerify(token, this.secret, {
      algorithms: ['HS256'],
      issuer: TOKEN_ISSUER,
      audience: TOKEN_AUDIENCE,
    });
    if (!payload.sub) {
      throw new Error('Access token has no subject.');
    }
    return payload.sub;
  }
}
