import { LoginThrottle } from './login-throttle.js';

describe('LoginThrottle', () => {
  it('blocks after the maximum failures and unblocks when the window passes', () => {
    let now = 1_000;
    const throttle = new LoginThrottle(3, 60_000, 100, () => now);
    for (let i = 0; i < 3; i += 1) {
      expect(throttle.isBlocked('a@x.test')).toBe(false);
      throttle.recordFailure('a@x.test');
    }
    expect(throttle.isBlocked('a@x.test')).toBe(true);
    expect(throttle.isBlocked('b@x.test')).toBe(false);
    now += 60_001;
    expect(throttle.isBlocked('a@x.test')).toBe(false);
  });

  it('forgets failures after a successful login', () => {
    const throttle = new LoginThrottle(2);
    throttle.recordFailure('a@x.test');
    throttle.reset('a@x.test');
    throttle.recordFailure('a@x.test');
    expect(throttle.isBlocked('a@x.test')).toBe(false);
  });
});
