/**
 * Uma única conexão com o WhatsApp (Baileys), compartilhada pelo bot e pelo site.
 * O número conectado funciona como um "aparelho conectado" (igual ao WhatsApp Web).
 *
 * Sobre o erro 405 ("Method Not Allowed"): ele vem do servidor do WhatsApp ainda no handshake,
 * antes de qualquer login. Não é problema de sessão: significa que o servidor recusou o *cliente*,
 * quase sempre porque a versão do WhatsApp Web anunciada pelo Baileys está velha demais.
 * Por isso a versão atual é buscada antes de conectar (ou fixada com WA_VERSION), e a sessão
 * salva NÃO é tocada nesse caso.
 */
import { mkdir, rename } from 'node:fs/promises';
import makeWASocket, {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  fetchLatestWaWebVersion,
  useMultiFileAuthState,
  type WAMessage,
  type WASocket,
} from 'baileys';
import pino from 'pino';
import qrcodeTerminal from 'qrcode-terminal';
import { config } from '../config.ts';

export type ConnectionStatus = 'desligado' | 'conectando' | 'aguardando-qr' | 'conectado';

type MessageHandler = (message: WAMessage, socket: WASocket) => Promise<void>;
type WaVersion = [number, number, number];

const VERSION_TIMEOUT_MS = 8_000;
const MAX_BACKOFF_MS = 60_000;
/** Depois de tantos 405 seguidos, avisa (uma vez) o que checar. */
const METHOD_NOT_ALLOWED_WARN_AT = 3;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`sem resposta em ${ms / 1000}s`)), ms);
    promise.then(
      value => { clearTimeout(timer); resolve(value); },
      error => { clearTimeout(timer); reject(error); },
    );
  });
}

function reasonName(code: number | undefined): string {
  if (code === undefined) return 'desconhecido';
  const entry = Object.entries(DisconnectReason).find(([, value]) => value === code);
  return entry ? entry[0] : code === 405 ? 'methodNotAllowed' : 'desconhecido';
}

function describeError(error: unknown): string {
  if (!error) return 'sem detalhes';
  if (error instanceof Error) return error.message || error.name;
  return String(error);
}

export class WhatsAppConnection {
  status: ConnectionStatus = 'desligado';
  /** Último QR recebido (texto bruto), enquanto espera escanear. */
  qr: string | undefined;
  socket: WASocket | undefined;

  private readonly authDir: string;
  private readonly handlers: MessageHandler[] = [];
  private readonly logger = pino({ level: process.env.LOG_LEVEL || 'silent' });
  private reconnectAttempt = 0;
  private reconnectTimer: NodeJS.Timeout | undefined;
  private stopping = false;
  /** Impede dois connect() ao mesmo tempo. */
  private connecting: Promise<void> | undefined;
  /** Cada socket criado recebe um número; eventos de sockets antigos são ignorados. */
  private generation = 0;
  private waVersion: WaVersion | undefined;
  private consecutive405 = 0;
  private warned405 = false;

  constructor(authDir: string) {
    this.authDir = authDir;
  }

  /** Número conectado (só dígitos), quando conectado. */
  get number(): string | undefined {
    return this.socket?.user?.id?.split(':')[0]?.split('@')[0];
  }

  onMessage(handler: MessageHandler): void {
    this.handlers.push(handler);
  }

  /** Inicia a conexão. Falhas viram nova tentativa com espera crescente (não derrubam o processo). */
  async start(): Promise<void> {
    this.stopping = false;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = undefined;
    if (this.connecting) return this.connecting;
    this.connecting = this.connect()
      .catch(error => {
        console.error(`[whatsapp] falha ao abrir a conexão: ${describeError(error)}`);
        this.status = 'conectando';
        this.scheduleReconnect(this.nextBackoff(), 'falha ao abrir a conexão');
      })
      .finally(() => { this.connecting = undefined; });
    return this.connecting;
  }

  /** Versão do WhatsApp Web anunciada ao servidor: WA_VERSION > versão atual online > padrão do Baileys. */
  private async resolveVersion(forceRefresh: boolean): Promise<WaVersion | undefined> {
    if (config.waVersion) return config.waVersion;
    if (this.waVersion && !forceRefresh) return this.waVersion;

    const sources: Array<[string, () => Promise<{ version: WaVersion | number[]; isLatest?: boolean; error?: unknown }>]> = [
      ['web.whatsapp.com', () => fetchLatestWaWebVersion() as never],
      ['baileys', () => fetchLatestBaileysVersion() as never],
    ];
    for (const [name, load] of sources) {
      try {
        const result = await withTimeout(load(), VERSION_TIMEOUT_MS);
        if (result.isLatest !== false && result.version.length === 3) {
          this.waVersion = result.version as WaVersion;
          console.log(`[whatsapp] versão do WhatsApp Web: ${this.waVersion.join('.')} (fonte: ${name})`);
          return this.waVersion;
        }
        console.warn(`[whatsapp] não consegui a versão atual via ${name}: ${describeError(result.error)}`);
      } catch (error) {
        console.warn(`[whatsapp] não consegui a versão atual via ${name}: ${describeError(error)}`);
      }
    }
    console.warn('[whatsapp] usando a versão embutida no Baileys; se der 405, defina WA_VERSION ou atualize o Baileys.');
    return this.waVersion; // pode ser undefined: o Baileys usa a versão padrão dele
  }

  private async connect(): Promise<void> {
    // Encerra qualquer socket anterior antes de abrir outro (evita duas conexões na mesma sessão).
    const generation = ++this.generation;
    const previous = this.socket;
    this.socket = undefined;
    if (previous) {
      try { previous.end(undefined); } catch { /* já estava fechado */ }
    }

    await mkdir(this.authDir, { recursive: true });
    const { state, saveCreds } = await useMultiFileAuthState(this.authDir);
    const version = await this.resolveVersion(this.consecutive405 > 0);
    if (generation !== this.generation || this.stopping) return; // outro connect()/stop() passou na frente

    this.status = 'conectando';
    const socket = makeWASocket({
      auth: state,
      ...(version ? { version } : {}),
      browser: Browsers.macOS('Desktop'),
      logger: this.logger,
      markOnlineOnConnect: false,
      syncFullHistory: false,
    });
    this.socket = socket;
    const isCurrent = () => this.socket === socket && this.generation === generation;

    socket.ev.on('creds.update', () => {
      saveCreds().catch(error => console.error(`[whatsapp] não salvei a sessão: ${describeError(error)}`));
    });

    socket.ev.on('connection.update', ({ connection, lastDisconnect, qr }) => {
      if (!isCurrent()) return;

      if (qr) {
        this.qr = qr;
        this.status = 'aguardando-qr';
        console.log('\n[whatsapp] Escaneie o QR (WhatsApp › Aparelhos conectados › Conectar aparelho):\n');
        qrcodeTerminal.generate(qr, { small: true });
      }

      if (connection === 'open') {
        this.qr = undefined;
        this.status = 'conectado';
        this.reconnectAttempt = 0;
        this.consecutive405 = 0;
        this.warned405 = false;
        console.log(`[whatsapp] conectado como +${this.number}`);
        console.log('[bot] pronto! Adicione este número a um grupo e mande um vídeo com a legenda /cup.');
      }

      if (connection === 'close' && !this.stopping) this.handleClose(lastDisconnect?.error);
    });

    socket.ev.on('messages.upsert', ({ messages, type }) => {
      if (!isCurrent()) return;
      // 'append' inclui mensagens que o próprio número mandou pelo celular (quando o bot roda no seu número).
      // Repetições são descartadas pelo handler (id já visto) e mensagens velhas pela idade.
      if (type !== 'notify' && type !== 'append') return;
      for (const message of messages)
        for (const handler of this.handlers)
          handler(message, socket).catch(error => console.error('[bot] erro ao tratar mensagem:', error));
    });
  }

  private handleClose(error: unknown): void {
    const code = (error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode;
    const detail = describeError(error);
    const label = `${code ?? '?'} ${reasonName(code)}`;
    this.qr = undefined;
    this.status = 'conectando';

    if (code === DisconnectReason.restartRequired) {
      // Normal logo após escanear o QR: o WhatsApp pede para reabrir o socket.
      console.log('[whatsapp] reiniciando a conexão (normal após o pareamento)...');
      this.scheduleReconnect(500, 'restartRequired');
      return;
    }

    if (code === DisconnectReason.loggedOut) {
      // O celular removeu o aparelho: a sessão não serve mais. Guardamos uma cópia (não apagamos)
      // e abrimos uma sessão nova, que mostra um QR.
      console.warn(`[whatsapp] sessão encerrada pelo celular (${label}: ${detail}); guardando a sessão antiga e gerando um QR novo.`);
      void this.archiveSession()
        .then(() => this.scheduleReconnect(500, 'novo pareamento'))
        .catch(archiveError => {
          console.error(`[whatsapp] não consegui guardar a sessão antiga: ${describeError(archiveError)}`);
          this.status = 'desligado';
        });
      return;
    }

    if (code === DisconnectReason.connectionReplaced) {
      console.error(`[whatsapp] outra cópia abriu esta mesma sessão (${label}). Feche a outra e reinicie.`);
      this.status = 'desligado';
      return;
    }

    if (code === DisconnectReason.forbidden) {
      console.error(`[whatsapp] acesso negado pelo WhatsApp (${label}: ${detail}). O número pode estar restrito; não vou insistir.`);
      this.status = 'desligado';
      return;
    }

    if (code === 405) {
      this.consecutive405++;
      if (this.consecutive405 >= METHOD_NOT_ALLOWED_WARN_AT && !this.warned405) {
        this.warned405 = true;
        console.error([
          `[whatsapp] o servidor recusou o handshake ${this.consecutive405}x seguidas (405: ${detail}).`,
          '  A sessão salva está intacta e NÃO foi apagada. Causas prováveis, em ordem:',
          `  1) versão do WhatsApp Web recusada (usada: ${(config.waVersion ?? this.waVersion)?.join('.') ?? 'padrão do Baileys'}):`,
          '     atualize com "npm install baileys@latest" ou fixe WA_VERSION=2.3000.x no .env;',
          '  2) sem acesso a web.whatsapp.com (rede, proxy, DNS ou IP de datacenter bloqueado);',
          '  3) relógio do sistema errado.',
        ].join('\n'));
      }
    } else {
      this.consecutive405 = 0;
    }

    this.scheduleReconnect(this.nextBackoff(), `${label}: ${detail}`);
  }

  private nextBackoff(): number {
    return Math.min(MAX_BACKOFF_MS, 1000 * 2 ** Math.min(this.reconnectAttempt++, 6));
  }

  /** Agenda UMA reconexão; chamadas repetidas substituem a anterior em vez de somar. */
  private scheduleReconnect(delayMs: number, reason: string): void {
    if (this.stopping) return;
    clearTimeout(this.reconnectTimer);
    if (reason !== 'restartRequired') {
      console.warn(`[whatsapp] conexão caiu (${reason}); tentando de novo em ${delayMs / 1000}s`);
    }
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined;
      void this.start();
    }, delayMs);
  }

  /** Move a sessão inválida para uma pasta de backup em vez de apagá-la. */
  private async archiveSession(): Promise<void> {
    const backup = `${this.authDir}.invalida-${new Date().toISOString().replace(/[:.]/g, '-')}`;
    await rename(this.authDir, backup);
    console.warn(`[whatsapp] sessão antiga guardada em ${backup}`);
  }

  /** Socket pronto para enviar, ou erro explicando por quê. */
  ready(): WASocket {
    if (this.status !== 'conectado' || !this.socket) throw new Error('O WhatsApp do bot não está conectado.');
    return this.socket;
  }

  /** Converte um telefone digitado (+55 11 9...) no JID do WhatsApp, conferindo se o número existe. */
  async resolvePhone(phone: string): Promise<string | undefined> {
    const digits = phone.replace(/\D/g, '');
    if (digits.length < 10 || digits.length > 15) return undefined;
    const [result] = (await this.ready().onWhatsApp(digits)) ?? [];
    return result?.exists ? result.jid : undefined;
  }

  async stop(): Promise<void> {
    this.stopping = true;
    this.generation++;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = undefined;
    try { this.socket?.end(undefined); } catch { /* já estava fechado */ }
    this.status = 'desligado';
  }
}
