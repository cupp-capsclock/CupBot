/** Configuração lida do ambiente (veja .env.example). */
import { existsSync, readFileSync } from 'node:fs';

// Carrega um .env simples (CHAVE=valor) se existir, sem sobrescrever o que já veio do ambiente.
if (existsSync('.env')) {
  for (const line of readFileSync('.env', 'utf8').split(/\r?\n/)) {
    const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (match && process.env[match[1]!] === undefined) process.env[match[1]!] = match[2]!.replace(/^["']|["']$/g, '');
  }
}

const env = (key: string, fallback: string) => process.env[key]?.trim() || fallback;
const num = (key: string, fallback: number) => {
  const value = Number(process.env[key]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
};

/** WA_VERSION=2.3000.1023223821 fixa a versão do WhatsApp Web anunciada (opcional). */
const parseVersion = (value: string): [number, number, number] | undefined => {
  const parts = value.split('.').map(Number);
  return parts.length === 3 && parts.every(Number.isInteger) ? [parts[0]!, parts[1]!, parts[2]!] : undefined;
};

export const config = {
  port: num('PORT', 3000),
  adminToken: env('ADMIN_TOKEN', ''),
  authDir: env('AUTH_DIR', 'dados/whatsapp-auth'),
  waVersion: parseVersion(env('WA_VERSION', '')),
  botPrefix: env('BOT_PREFIX', '/'),
  packName: env('STICKER_PACK', 'CupBot'),
  publisher: env('STICKER_PUBLISHER', 'cupbot'),
  maxSoundSeconds: Math.min(60, num('MAX_SOUND_SECONDS', 30)),
  concurrency: num('CONCURRENCY', 2),
  webSendEnabled: env('WEB_SEND_ENABLED', '1') !== '0',
};
