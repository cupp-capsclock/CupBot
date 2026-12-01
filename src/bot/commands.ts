import { parseRange, type TimeRange } from '../core/time.ts';

export type CommandName = 'som' | 'fig' | 'ajuda';

export type Command = {
  name: CommandName;
  /** Trecho pedido: "/cup 0:05" ou "/cup 0:05-0:12". */
  range?: TimeRange;
  /** "/cup inteiro" mantém o quadro todo (bordas transparentes) em vez de cortar o centro. */
  fit: 'cortar' | 'inteiro';
};

const ALIASES: Record<string, CommandName> = {
  som: 'som', cup: 'som', s: 'som', fs: 'som', sticker: 'som',
  fig: 'fig', f: 'fig', figurinha: 'fig',
  ajuda: 'ajuda', help: 'ajuda', comandos: 'ajuda',
};

/**
 * Lê um comando no começo do texto. Aceita o prefixo configurado e também "!" (costume de outros bots).
 * Ex.: "/cup", "/cup 0:42", "/cup 1:02-1:10 inteiro", "!fig".
 */
export function parseCommand(text: string | undefined, prefix = '/'): Command | undefined {
  if (!text) return undefined;
  const trimmed = text.trim();
  const usedPrefix = [prefix, '!'].find(p => p && trimmed.startsWith(p));
  if (!usedPrefix) return undefined;
  const [word = '', ...args] = trimmed.slice(usedPrefix.length).split(/\s+/);
  const name = ALIASES[word.toLowerCase()];
  if (!name) return undefined;
  let range: TimeRange | undefined;
  let fit: Command['fit'] = 'cortar';
  for (const arg of args) {
    const lower = arg.toLowerCase();
    if (lower === 'inteiro' || lower === 'inteira' || lower === 'full') fit = 'inteiro';
    else range ??= parseRange(arg);
  }
  return { name, range, fit };
}

export function helpText(prefix: string, maxSeconds: number): string {
  return [
    '🔊 *CupBot* · figurinha com som',
    '',
    `• Mande um vídeo com a legenda *${prefix}cup*`,
    `• Ou responda a um vídeo com *${prefix}cup*`,
    `• Trecho: *${prefix}cup 0:05* (10 s a partir de 0:05) ou *${prefix}cup 0:05-0:12* (até ${maxSeconds} s)`,
    `• Sem cortar as bordas: *${prefix}cup inteiro*`,
    `• Figurinha sem som: *${prefix}fig*`,
  ].join('\n');
}
