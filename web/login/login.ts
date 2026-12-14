import { APIError, json, message } from '../src/http';
import { langText, readLang, setDocumentLang, type TextKey } from '../src/i18n';
import { getBrandLogo, subscribeTheme } from '../src/theme';
import { loginText, type LoginKey } from './messages';
import '../src/common.css';
import './login.css';

const form = document.querySelector<HTMLFormElement>('#login-form')!;
const password = document.querySelector<HTMLInputElement>('#password')!;
const submit = form.querySelector<HTMLButtonElement>('button')!;
const status = document.querySelector<HTMLParagraphElement>('#login-message')!;
const logo = document.querySelector<HTMLImageElement>('.brand-logo')!;
function updateLogo() {
  const src = getBrandLogo();
  if (logo.getAttribute('src') !== src) logo.src = src;
}
updateLogo();
subscribeTheme(updateLogo);
const lang = readLang();
setDocumentLang(lang);
document.title = loginText(lang, 'loginTitle') + ' · KURUMA Tutor';
for (const element of document.querySelectorAll<HTMLElement>('[data-text]')) {
  element.textContent = loginText(lang, element.dataset.text as LoginKey);
}
for (const element of document.querySelectorAll<HTMLElement>('[data-shared]')) {
  element.textContent = langText(lang, element.dataset.shared as TextKey);
}
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (submit.disabled) return;
  submit.disabled = true;
  status.hidden = true;
  submit.textContent = loginText(lang, 'checking');
  try {
    await json('/api/v1/admin/login', { method: 'POST', body: { password: password.value } });
    location.reload();
  } catch (error) {
    status.textContent = error instanceof APIError && error.status === 401
      ? loginText(lang, 'passwordWrong') : message(error, lang);
    status.hidden = false;
    password.focus();
  } finally {
    submit.disabled = false;
    submit.textContent = loginText(lang, 'login');
  }
});
