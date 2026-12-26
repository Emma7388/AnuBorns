// Regresiones de CAPTCHA modal y Content Security Policy en flujos de Auth.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

const root = process.cwd();
const read = (file) => readFile(path.join(root, file), "utf8");

test("registro, login y recuperación entregan el token del CAPTCHA modal a Supabase", async () => {
  const [login, register, modal] = await Promise.all([
    read("src/scripts/login.js"),
    read("src/scripts/register.js"),
    read("src/components/TurnstileModal.astro"),
  ]);

  assert.match(login, /requestCaptcha\(loginForm, "login"\)/);
  assert.match(login, /requestCaptcha\(loginForm, "recovery"\)/);
  assert.match(login, /signInWithPassword[\s\S]*captchaToken:\s*captcha\.token/);
  assert.match(login, /resetPasswordForEmail[\s\S]*captchaToken:\s*captcha\.token/);
  assert.match(register, /requestCaptcha\(registerForm, "register"\)/);
  assert.match(register, /signUp[\s\S]*captchaToken:\s*captcha\.token/);
  assert.match(modal, /render=explicit/);
  assert.match(modal, /data-turnstile-modal/);
  const turnstile = await read("src/lib/turnstile.js");
  assert.match(turnstile, /matchMedia\("\(max-width: 559px\)"\)/);
  assert.match(turnstile, /size = window\.matchMedia[\s\S]*\? "compact"[\s\S]*: "flexible"/);
});

test("la CSP habilita Cloudflare sólo para el CAPTCHA modal", async () => {
  const config = await read("astro.config.mjs");
  assert.match(config, /frame-src https:\/\/challenges\.cloudflare\.com/);
  assert.match(config, /connect-src[^\n]+https:\/\/challenges\.cloudflare\.com/);
  assert.match(config, /resource:\s*"https:\/\/challenges\.cloudflare\.com"/);
  assert.doesNotMatch(config, /script-src[^\n]*'unsafe-inline'/);
});

test("los scripts propios que se renderizan en línea se procesan para CSP", async () => {
  const files = [
    "src/layouts/BaseLayout.astro",
    "src/layouts/MainLayout.astro",
    "src/pages/vendedor-publico/[userId].astro",
  ];

  for (const file of files) {
    const source = await read(file);
    // El único script no procesado es un archivo externo propio, permitido por 'self'.
    const checked = file === "src/layouts/BaseLayout.astro"
      ? source.replace('<script is:inline src="/theme-init.js"></script>', "")
      : source;
    assert.doesNotMatch(checked, /<script\b[^>]*\bis:inline\b/, `${file} omite el hash CSP de Astro`);
  }
});
