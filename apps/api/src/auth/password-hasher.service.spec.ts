import { PasswordHasher } from './password-hasher.service.js';

describe('PasswordHasher', () => {
  const hasher = new PasswordHasher();

  it('stores a salted scrypt hash and verifies the correct password', async () => {
    const password = 'correct-horse-battery-staple';
    const hash = await hasher.hash(password);

    expect(hash).toMatch(/^scrypt\$32768\$8\$1\$/);
    expect(hash).not.toContain(password);
    await expect(hasher.verify(password, hash)).resolves.toBe(true);
    await expect(hasher.verify('incorrect-password', hash)).resolves.toBe(false);
  });

  it('rejects malformed or unsupported hash parameters safely', async () => {
    await expect(
      hasher.verify('irrelevant-password', 'scrypt$1$1$1$bad$bad'),
    ).resolves.toBe(false);
  });

  it('enforces minimum password length when hashing', async () => {
    await expect(hasher.hash('too-short')).rejects.toThrow(TypeError);
  });
});
