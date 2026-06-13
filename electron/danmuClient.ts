import { EventEmitter } from 'node:events';
import zlib from 'node:zlib';
import WebSocket from 'ws';
import type { BiliApi } from './biliApi';
import type { DanmuMessage } from './types';

interface DanmuClientOptions {
  api: BiliApi;
  roomId: string;
  uid: number;
}

export class DanmuClient extends EventEmitter {
  private api: BiliApi;
  private roomId: string;
  private uid: number;
  private ws: WebSocket | null = null;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private running = false;
  private reconnectAttempts = 0;

  constructor(options: DanmuClientOptions) {
    super();
    this.api = options.api;
    this.roomId = options.roomId;
    this.uid = options.uid;
  }

  get isRunning(): boolean {
    return this.running;
  }

  async start(): Promise<void> {
    await this.stop();
    this.running = true;
    this.reconnectAttempts = 0;
    await this.connect();
  }

  async stop(): Promise<void> {
    this.running = false;
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      this.ws.removeAllListeners();
      this.ws.close();
      this.ws = null;
    }
  }

  private async connect(): Promise<void> {
    try {
      const info = await this.api.getDanmuInfo(this.roomId);
      if (info.code !== 0 || !info.data?.host_list?.length) {
        throw new Error(info.msg || info.message || '弹幕服务器信息获取失败');
      }

      const host = info.data.host_list[0];
      const url = `wss://${host.host}:${host.wss_port}/sub`;
      this.ws = new WebSocket(url, {
        headers: {
          ...this.api.headers,
          cookie: this.api.cookieString
        }
      });

      this.ws.on('open', () => {
        this.sendAuth(info.data.token);
        this.startHeartbeat();
        this.reconnectAttempts = 0;
        this.emitSystem('弹幕服务器连接成功');
      });

      this.ws.on('message', (data) => {
        if (Buffer.isBuffer(data)) {
          this.decodePacket(data);
        }
      });

      this.ws.on('close', () => {
        if (this.running) {
          this.scheduleReconnect();
        }
      });

      this.ws.on('error', () => {
        if (this.running) {
          this.scheduleReconnect();
        }
      });
    } catch (error) {
      this.emitSystem(error instanceof Error ? error.message : '弹幕连接失败');
      this.scheduleReconnect();
    }
  }

  private startHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
    }
    this.sendPacket(2, '');
    this.heartbeatTimer = setInterval(() => this.sendPacket(2, ''), 30000);
  }

  private scheduleReconnect(): void {
    if (!this.running || this.reconnectTimer) {
      return;
    }
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    this.reconnectAttempts += 1;
    const wait = Math.min(5 * 2 ** (this.reconnectAttempts - 1), 60);
    this.emitSystem(`弹幕连接断开，${wait} 秒后重连`);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.running) {
        void this.connect();
      }
    }, wait * 1000);
  }

  private sendAuth(token: string): void {
    this.sendPacket(
      7,
      JSON.stringify({
        uid: Number(this.uid || 0),
        roomid: Number(this.roomId),
        protover: 3,
        platform: 'web',
        type: 2,
        key: token
      })
    );
  }

  private sendPacket(operation: number, body: string): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return;
    }
    const bodyBuffer = Buffer.from(body, 'utf8');
    const header = Buffer.alloc(16);
    header.writeUInt32BE(16 + bodyBuffer.length, 0);
    header.writeUInt16BE(16, 4);
    header.writeUInt16BE(1, 6);
    header.writeUInt32BE(operation, 8);
    header.writeUInt32BE(1, 12);
    this.ws.send(Buffer.concat([header, bodyBuffer]));
  }

  private decodePacket(buffer: Buffer): void {
    let offset = 0;
    while (offset + 16 <= buffer.length) {
      const packetLen = buffer.readUInt32BE(offset);
      const headerLen = buffer.readUInt16BE(offset + 4);
      const protoVer = buffer.readUInt16BE(offset + 6);
      const operation = buffer.readUInt32BE(offset + 8);
      const body = buffer.subarray(offset + headerLen, offset + packetLen);

      if (protoVer === 2) {
        this.decodePacket(zlib.inflateSync(body));
      } else if (protoVer === 3) {
        this.decodePacket(zlib.brotliDecompressSync(body));
      } else if (operation === 5) {
        this.handleCommandBody(body);
      } else if (operation === 8) {
        this.emitSystem('弹幕认证成功');
      }

      offset += packetLen;
    }
  }

  private handleCommandBody(body: Buffer): void {
    try {
      const command = JSON.parse(body.toString('utf8'));
      this.handleCommand(command);
    } catch {
      this.emitSystem('弹幕消息解析失败');
    }
  }

  private handleCommand(command: any): void {
    const cmd = String(command?.cmd ?? '');
    const now = Date.now();

    if (cmd.startsWith('DANMU_MSG')) {
      const info = command.info ?? [];
      const extra = info?.[0]?.[15];
      const message: DanmuMessage = {
        id: `${now}-${Math.random()}`,
        type: 'danmu',
        uid: info?.[2]?.[0],
        uname: info?.[2]?.[1] ?? '匿名用户',
        face: extra?.user?.base?.face ?? '',
        msg: String(info?.[1] ?? ''),
        time: now
      };
      this.emit('message', message);
      return;
    }

    if (cmd === 'INTERACT_WORD' || cmd.startsWith('INTERACT_WORD_V2')) {
      const data = command.data ?? {};
      const msgType = Number(data.msg_type);
      const msg = msgType === 1 ? '进入直播间' : msgType === 2 ? '关注了直播间' : msgType === 3 ? '分享了直播间' : '';
      if (msg) {
        this.emit('message', {
          id: `${now}-${Math.random()}`,
          type: 'interact',
          uid: data.uid,
          uname: data.uname ?? '',
          msg,
          time: now
        } satisfies DanmuMessage);
      }
      return;
    }

    if (cmd.startsWith('ENTRY_EFFECT')) {
      const data = command.data ?? {};
      if (data.copy_writing) {
        this.emit('message', {
          id: `${now}-${Math.random()}`,
          type: 'interact',
          uid: data.uid,
          uname: '',
          msg: String(data.copy_writing).replaceAll('<%', '').replaceAll('%>', ''),
          time: now
        } satisfies DanmuMessage);
      }
      return;
    }

    if (cmd.startsWith('SEND_GIFT') || cmd.startsWith('COMBO_SEND')) {
      const data = command.data ?? {};
      this.emit('message', {
        id: `${now}-${Math.random()}`,
        type: 'gift',
        uid: data.uid,
        uname: data.uname ?? '',
        face: data.face ?? '',
        msg: `${data.uname ?? ''} ${data.action ?? '投喂'} ${data.giftName ?? data.gift_name ?? ''} x ${
          data.num ?? data.combo_num ?? 1
        }`,
        giftName: data.giftName ?? data.gift_name,
        num: data.num ?? data.combo_num,
        action: data.action ?? '投喂',
        time: now
      } satisfies DanmuMessage);
    }
  }

  private emitSystem(msg: string): void {
    this.emit('message', {
      id: `${Date.now()}-${Math.random()}`,
      type: 'system',
      msg,
      time: Date.now()
    } satisfies DanmuMessage);
  }
}
