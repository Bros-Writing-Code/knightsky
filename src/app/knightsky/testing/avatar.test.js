import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getProfile } from '../../../atproto/auth.js';
import { loadAvatar } from '../avatar.js';

vi.mock('../../../atproto/auth.js', () => ({ getProfile: vi.fn() }));

const ALI = 'did:example:ali';
const PICTURE = 'https://cdn.example/ali.jpg';

let node;
let img;
beforeEach(() => {
  vi.resetAllMocks();
  node = { textContent: '?', replaceChildren: vi.fn() };
  img = { addEventListener: vi.fn() };
  vi.stubGlobal('document', { createElement: () => img });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('shows the first letter of the handle, not of the display name', async () => {
  getProfile.mockResolvedValue({ handle: 'ali.bsky.social', displayName: 'Mohammadi' });
  await loadAvatar(node, ALI);
  expect(getProfile).toHaveBeenCalledWith(ALI);
  expect(node.textContent).toBe('A');
  expect(node.replaceChildren).not.toHaveBeenCalled();
});

it('replaces the letter with the picture once the picture has loaded', async () => {
  getProfile.mockResolvedValue({ handle: 'ali.bsky.social', avatar: PICTURE });
  await loadAvatar(node, ALI);
  expect(img.src).toBe(PICTURE);
  expect(node.textContent).toBe('A');
  expect(node.replaceChildren).not.toHaveBeenCalled();

  const [type, onLoad] = img.addEventListener.mock.calls[0];
  expect(type).toBe('load');
  onLoad();
  expect(node.replaceChildren).toHaveBeenCalledWith(img);
});

it('keeps the placeholder when the lookup fails', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  getProfile.mockRejectedValue(new Error('offline'));
  await loadAvatar(node, ALI);
  expect(node.textContent).toBe('?');
});
