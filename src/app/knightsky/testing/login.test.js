import { beforeEach, expect, it, vi } from 'vitest';
import { initAuth, signIn } from '../../../atproto/auth.js';
import { mountLogin } from '../login.js';

vi.mock('../../../atproto/auth.js', () => ({ initAuth: vi.fn(), signIn: vi.fn() }));

let elements;
let replace;
beforeEach(() => {
  vi.resetAllMocks();
  replace = vi.fn();
  elements = {};
  for (const id of ['login-form', 'handle', 'submit', 'checking', 'signed-out', 'error']) {
    elements[id] = {
      hidden: false,
      textContent: '',
      value: '',
      disabled: false,
      addEventListener(type, fn) {
        this[type] = fn;
      },
      focus() {},
    };
  }
  vi.stubGlobal('document', { getElementById: (id) => elements[id] });
  vi.stubGlobal('window', { location: { replace } });
});

it('normalizes the handle and allows retry after a failed redirect', async () => {
  signIn.mockRejectedValue(new Error('network'));
  await mountLogin();
  elements.handle.value = ' @alice.bsky.social ';
  await elements['login-form'].submit({ preventDefault() {} });
  expect(signIn).toHaveBeenCalledWith('alice.bsky.social');
  expect(elements.error.textContent).toContain('try again');
  expect(elements.submit.disabled).toBe(false);
});

it('opens My games for an existing or newly authorized session', async () => {
  initAuth.mockResolvedValue({ sub: 'did:example:alice' });
  await mountLogin();
  expect(replace).toHaveBeenCalledWith('/knightsky/my-games.html');
});

it('shows the login form if session initialization fails', async () => {
  initAuth.mockRejectedValue(new Error('offline'));
  await mountLogin();
  expect(elements['signed-out'].hidden).toBe(false);
  expect(elements.error.textContent).toContain('try again');
});
