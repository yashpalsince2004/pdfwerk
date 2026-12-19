import { passwordError } from './protect.ts';

function createStrengthMeter(form: HTMLFormElement, de: boolean) {
  const meter = form.querySelector<HTMLButtonElement>('#password-strength')!;
  const wrap = meter.parentElement!;
  const tip = form.querySelector<HTMLElement>('#password-checklist')!;
  const status = wrap.querySelector<HTMLElement>('[role="status"]')!;
  const levels = de
    ? { empty: 'Passwortstärke', weak: 'Schwach', medium: 'Mittel', strong: 'Stark' }
    : { empty: 'Password strength', weak: 'Weak', medium: 'Medium', strong: 'Strong' };
  const rules = {
    mixed: (s: string) => /\p{Ll}/u.test(s) && /\p{Lu}/u.test(s),
    digit: (s: string) => /[0-9]/.test(s),
    special: (s: string) => /[\p{P}\p{S}]/u.test(s),
    length: (s: string) => Array.from(s).length >= 8,
  };
  const checks = Object.entries(rules).map(([key, test]) => {
    const row = tip.querySelector<HTMLElement>(`[data-rule="${key}"]`)!;
    return { row, test, state: row.querySelector<HTMLElement>('.strength-status')! };
  });

  function hide() {
    tip.hidden = true;
    form.ownerDocument.removeEventListener('keydown', escape);
    form.ownerDocument.removeEventListener('pointerdown', outside);
  }
  function escape(event: KeyboardEvent) {
    if (event.key === 'Escape') hide();
  }
  function outside(event: PointerEvent) {
    if (!wrap.contains(event.target as Node)) hide();
  }
  function show() {
    tip.hidden = false;
    form.ownerDocument.addEventListener('keydown', escape);
    form.ownerDocument.addEventListener('pointerdown', outside);
  }
  // Mouse hover follows only the visible track. Keep the larger button for touch.
  const track = meter.querySelector<HTMLElement>('.strength-track')!;
  track.onpointerenter = e => { if (e.pointerType === 'mouse') show(); };
  track.onpointerleave = e => { if (e.pointerType === 'mouse') hide(); };
  meter.onfocus = () => { if (meter.matches(':focus-visible')) show(); };
  meter.onblur = hide;
  meter.onclick = e => {
    if ((e as PointerEvent).pointerType === 'mouse') return;
    if (tip.hidden) show();
    else if ((e as PointerEvent).pointerType === 'touch' || e.detail === 0) hide();
  };

  return (value: string) => {
    let count = 0;
    for (const { row, test, state } of checks) {
      const met = test(value);
      if (met) count++;
      row.dataset.met = String(met);
      state.textContent = de ? (met ? ' erfüllt' : ' fehlt') : (met ? ' met' : ' missing');
    }
    const level = !value ? 'empty' : count === 4 ? 'strong' : count >= 2 ? 'medium' : 'weak';
    const label = value ? `${levels.empty} – ${levels[level]} (${count}/4)` : levels.empty;
    meter.dataset.level = level;
    meter.style.setProperty('--strength', String(value ? Math.max(0.125, count / 4) : 0));
    meter.setAttribute('aria-label', label);
    if (status.textContent !== label) status.textContent = label;
    if (!value) hide();
  };
}

export function createPasswordFields(form: HTMLFormElement, submit: HTMLButtonElement, de: boolean) {
  const password = form.querySelector<HTMLInputElement>('#pdf-password')!;
  const repeat = form.querySelector<HTMLInputElement>('#repeat-password')!;
  const note = form.querySelector<HTMLElement>('#password-note')!;
  const updateStrength = createStrengthMeter(form, de);
  const fields = [password, repeat].map(input => {
    const toggle = form.querySelector<HTMLButtonElement>(`[aria-controls="${input.id}"]`)!;
    function reveal(visible: boolean) {
      input.type = visible ? 'text' : 'password';
      toggle.setAttribute('aria-label', (visible ? toggle.dataset.hide : toggle.dataset.show)!);
    }
    toggle.onclick = () => reveal(input.type === 'password');
    return { input, reveal };
  });

  function validate() {
    updateStrength(password.value);
    const error = passwordError(password.value);
    const mismatch = repeat.value !== password.value;
    const invalid = Boolean(error && password.value);
    // Avoid showing a warning on each keystroke while confirming the password.
    const differs = !!repeat.value && mismatch &&
      (!password.value.startsWith(repeat.value) || form.ownerDocument.activeElement !== repeat);
    password.setAttribute('aria-invalid', String(invalid));
    repeat.setAttribute('aria-invalid', String(differs));
    submit.disabled = Boolean(error || mismatch);
    note.textContent = invalid
      ? error === 'passwordLong'
        ? (de ? 'Passwort zu lang. Maximal 127 UTF-8-Bytes.' : 'Password too long. Use at most 127 UTF-8 bytes.')
        : (de ? 'Bitte verwende mehr als nur Leerzeichen.' : 'Use more than just spaces.')
      : differs ? (de ? 'Die Passwörter stimmen nicht überein.' : 'Passwords do not match.') : '';
    return !submit.disabled;
  }
  repeat.onblur = validate;
  return {
    validate,
    value: () => password.value,
    reset() {
      for (const field of fields) {
        field.input.value = '';
        field.reveal(false);
      }
      validate();
    },
  };
}
