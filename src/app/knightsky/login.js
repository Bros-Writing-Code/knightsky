// @ts-check
/// <reference types="vite/client" />
import { initAuth, signIn } from '../../atproto/auth.js';

/** @param {string} id */
const element = (id) => /** @type {HTMLElement} */ (document.getElementById(id));

/** @param {SubmitEvent} event */
async function handleSignIn(event) {
  event.preventDefault();
  const input = /** @type {HTMLInputElement} */ (element('handle'));
  const submit = /** @type {HTMLButtonElement} */ (element('submit'));
  const handle = input.value.trim().replace(/^@/, '');
  if (!handle) {
    element('error').textContent = 'Enter your handle to continue.';
    input.focus();
    return;
  }
  element('error').textContent = '';
  submit.disabled = true;
  submit.textContent = 'Connecting…';
  try {
    await signIn(handle);
  } catch {
    element('error').textContent =
      'Could not sign in. Check your handle or connection and try again.';
    submit.disabled = false;
    submit.textContent = 'Continue →';
  }
}

/** Initializes OAuth and opens My games when a session is available. */
export async function mountLogin() {
  const form = /** @type {HTMLFormElement} */ (element('login-form'));
  form.addEventListener('submit', handleSignIn);
  try {
    const session = await initAuth();
    if (session) {
      window.location.replace(`${import.meta.env.BASE_URL}knightsky/my-games.html`);
      return;
    }
  } catch {
    element('error').textContent = 'Could not complete sign in. Please try again.';
  }
  element('checking').hidden = true;
  element('signed-out').hidden = false;
}
