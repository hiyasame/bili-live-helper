import axios, { AxiosInstance } from 'axios';
import crypto from 'node:crypto';
import { URLSearchParams } from 'node:url';
import type { LoginQrData, SavedUser } from './types';

const APP_KEY = 'aae92bc66f3edfab';
const APP_SEC = 'af125a0d5279fd576c1b4418a3e8276d';

const MIXIN_KEY_ENC_TAB = [
  46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49,
  33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13, 37, 48, 7, 16, 24, 55, 40,
  61, 26, 17, 0, 1, 60, 51, 30, 4, 22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11,
  36, 20, 34, 44, 52
];

const DEFAULT_HEADERS = {
  accept: 'application/json, text/plain, */*',
  'accept-language': 'zh-CN,zh;q=0.9',
  'content-type': 'application/x-www-form-urlencoded; charset=UTF-8',
  referer: 'https://live.bilibili.com/',
  origin: 'https://live.bilibili.com',
  'user-agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
};

function md5(input: string): string {
  return crypto.createHash('md5').update(input).digest('hex');
}

function encodeForm(data: Record<string, unknown>): string {
  const params = new URLSearchParams();
  Object.entries(data).forEach(([key, value]) => {
    if (value !== undefined && value !== null) {
      params.set(key, String(value));
    }
  });
  return params.toString();
}

function parseSetCookie(setCookie: string[] | undefined): Record<string, string> {
  const cookies: Record<string, string> = {};
  for (const raw of setCookie ?? []) {
    const first = raw.split(';')[0];
    const index = first.indexOf('=');
    if (index > 0) {
      cookies[first.slice(0, index)] = first.slice(index + 1);
    }
  }
  return cookies;
}

export function cookieStringToObject(cookie: string): Record<string, string> {
  const result: Record<string, string> = {};
  cookie
    .split(';')
    .map((item) => item.trim())
    .filter(Boolean)
    .forEach((item) => {
      const index = item.indexOf('=');
      if (index > 0) {
        result[item.slice(0, index)] = item.slice(index + 1);
      }
    });
  return result;
}

export function cookieObjectToString(cookies: Record<string, string>): string {
  return Object.entries(cookies)
    .filter(([, value]) => value !== undefined && value !== null && value !== '')
    .map(([key, value]) => `${key}=${value}`)
    .join('; ');
}

export class BiliApi {
  private client: AxiosInstance;
  private cookies: Record<string, string> = {};
  private cachedWbiKeys: { imgKey: string; subKey: string; expiresAt: number } | null = null;

  constructor(cookie?: string) {
    this.client = axios.create({
      timeout: 12000,
      headers: DEFAULT_HEADERS,
      validateStatus: () => true
    });
    if (cookie) {
      this.setCookie(cookie);
    }
  }

  get headers(): Record<string, string> {
    return DEFAULT_HEADERS;
  }

  get cookieString(): string {
    return cookieObjectToString(this.cookies);
  }

  get cookieObject(): Record<string, string> {
    return { ...this.cookies };
  }

  get csrf(): string {
    return this.cookies.bili_jct ?? '';
  }

  setCookie(cookie: string | Record<string, string>): void {
    this.cookies = typeof cookie === 'string' ? cookieStringToObject(cookie) : { ...cookie };
  }

  mergeCookies(cookies: Record<string, string>): void {
    this.cookies = { ...this.cookies, ...cookies };
  }

  async request<T = any>(
    method: 'GET' | 'POST',
    url: string,
    options: { params?: Record<string, unknown>; data?: Record<string, unknown>; useCookie?: boolean } = {}
  ): Promise<T> {
    const headers: Record<string, string> = { ...DEFAULT_HEADERS };
    if (options.useCookie !== false && this.cookieString) {
      headers.cookie = this.cookieString;
    }

    const response = await this.client.request({
      method,
      url,
      params: options.params,
      data: options.data ? encodeForm(options.data) : undefined,
      headers
    });

    this.mergeCookies(parseSetCookie(response.headers['set-cookie']));
    return response.data as T;
  }

  private appSign(params: Record<string, unknown>): Record<string, string> {
    const signed: Record<string, string> = { ...stringifyRecord(params), appkey: APP_KEY };
    const sorted = Object.keys(signed)
      .sort()
      .reduce<Record<string, string>>((acc, key) => {
        acc[key] = signed[key];
        return acc;
      }, {});
    const query = encodeForm(sorted);
    sorted.sign = md5(query + APP_SEC);
    return sorted;
  }

  private async getWbiKeys(): Promise<{ imgKey: string; subKey: string }> {
    const now = Date.now();
    if (this.cachedWbiKeys && this.cachedWbiKeys.expiresAt > now) {
      return this.cachedWbiKeys;
    }

    const res = await this.request<any>('GET', 'https://api.bilibili.com/x/web-interface/nav');
    const imgUrl: string | undefined = res?.data?.wbi_img?.img_url;
    const subUrl: string | undefined = res?.data?.wbi_img?.sub_url;
    if (!imgUrl || !subUrl) {
      throw new Error('获取 WBI key 失败');
    }

    const imgKey = imgUrl.split('/').pop()?.split('.')[0] ?? '';
    const subKey = subUrl.split('/').pop()?.split('.')[0] ?? '';
    this.cachedWbiKeys = { imgKey, subKey, expiresAt: now + 60 * 60 * 1000 };
    return { imgKey, subKey };
  }

  private async wbiSign(params: Record<string, unknown>): Promise<{ signed: Record<string, string>; query: string }> {
    const { imgKey, subKey } = await this.getWbiKeys();
    const mixinKey = MIXIN_KEY_ENC_TAB.map((index) => (imgKey + subKey)[index]).join('').slice(0, 32);
    const payload: Record<string, string> = {
      ...stringifyRecord(params),
      wts: String(Math.round(Date.now() / 1000))
    };
    const sorted = Object.keys(payload)
      .sort()
      .reduce<Record<string, string>>((acc, key) => {
        acc[key] = payload[key].replace(/[!'()*]/g, '');
        return acc;
      }, {});
    const query = encodeForm(sorted);
    sorted.w_rid = md5(query + mixinKey);
    return { signed: sorted, query: encodeForm(sorted) };
  }

  async getLoginQr(): Promise<LoginQrData> {
    const res = await this.request<any>(
      'GET',
      'https://passport.bilibili.com/x/passport-login/web/qrcode/generate',
      { useCookie: false }
    );
    if (res.code !== 0) {
      throw new Error(res.message || res.msg || '二维码获取失败');
    }
    return res.data;
  }

  async pollLoginQr(qrcodeKey: string): Promise<{ code: number; message?: string; cookies?: Record<string, string> }> {
    const response = await this.client.get('https://passport.bilibili.com/x/passport-login/web/qrcode/poll', {
      params: { qrcode_key: qrcodeKey },
      headers: DEFAULT_HEADERS
    });
    const cookies = parseSetCookie(response.headers['set-cookie']);
    const data = response.data?.data ?? {};
    return { code: data.code, message: data.message, cookies };
  }

  async getUserInfo(): Promise<any> {
    return this.request('GET', 'https://api.bilibili.com/x/web-interface/nav');
  }

  async getUserStat(): Promise<any> {
    return this.request('GET', 'https://api.bilibili.com/x/web-interface/nav/stat');
  }

  async getRoomIdByUid(uid: string): Promise<any> {
    return this.request('GET', 'https://api.live.bilibili.com/room/v2/Room/room_id_by_uid', {
      params: { uid }
    });
  }

  async fetchLoggedInUser(): Promise<SavedUser> {
    const nav = await this.getUserInfo();
    if (nav.code !== 0 || !nav.data?.isLogin) {
      throw new Error('未登录或登录态已失效');
    }

    const uid = String(nav.data.mid);
    const room = await this.getRoomIdByUid(uid);
    let roomId = '';
    if (room.code === 0 && room.data?.room_id) {
      roomId = String(room.data.room_id);
    } else if (nav.data.live_room?.roomid) {
      roomId = String(nav.data.live_room.roomid);
    }
    if (!roomId || roomId === '0') {
      throw new Error('该账号未开通直播间');
    }

    const stat = await this.getUserStat().catch(() => ({ code: -1, data: {} }));
    const full = nav.data;
    return {
      uid,
      uname: full.uname ?? '未知用户',
      face: full.face ?? '',
      cookie: this.cookieString,
      roomId,
      csrf: this.csrf,
      level: full.level_info?.current_level ?? 0,
      follower: stat?.data?.follower ?? 0,
      lastTitle: '',
      lastAreaId: '',
      lastAreaName: []
    };
  }

  async getAreaList(): Promise<any> {
    return this.request('GET', 'https://api.live.bilibili.com/room/v1/Area/getList', {
      params: { show_pinyin: 1 }
    });
  }

  async updateTitle(roomId: string, title: string, csrf: string): Promise<any> {
    return this.request('POST', 'https://api.live.bilibili.com/room/v1/Room/update', {
      data: {
        room_id: roomId,
        platform: 'pc_link',
        title,
        csrf_token: csrf,
        csrf
      }
    });
  }

  async updateArea(roomId: string, areaId: string, csrf: string): Promise<any> {
    return this.request('POST', 'https://api.live.bilibili.com/room/v1/Room/update', {
      data: {
        room_id: roomId,
        area_id: areaId,
        platform: 'pc_link',
        csrf_token: csrf,
        csrf
      }
    });
  }

  async startLive(roomId: string, areaId: string, csrf: string): Promise<any> {
    const now = await this.request<any>('GET', 'https://api.bilibili.com/x/report/click/now');
    if (now.code !== 0) {
      return now;
    }

    const versionParams = this.appSign({ system_version: 2, ts: now.data.now });
    const version = await this.request<any>(
      'GET',
      'https://api.live.bilibili.com/xlive/app-blink/v1/liveVersionInfo/getHomePageLiveVersion',
      { params: versionParams }
    );
    if (version.code !== 0) {
      return version;
    }

    return this.request('POST', 'https://api.live.bilibili.com/room/v1/Room/startLive', {
      data: this.appSign({
        room_id: roomId,
        platform: 'pc_link',
        area_v2: areaId,
        backup_stream: '0',
        csrf_token: csrf,
        csrf,
        build: version.data.build,
        version: version.data.curr_version,
        ts: now.data.now
      })
    });
  }

  async stopLive(roomId: string, csrf: string): Promise<any> {
    return this.request('POST', 'https://api.live.bilibili.com/room/v1/Room/stopLive', {
      data: {
        room_id: roomId,
        platform: 'pc_link',
        csrf_token: csrf,
        csrf
      }
    });
  }

  async getBuvid3(): Promise<string | null> {
    const res = await this.request<any>('GET', 'https://api.bilibili.com/x/frontend/finger/spi');
    return res.code === 0 ? res.data?.b_3 ?? null : null;
  }

  async getDanmuInfo(roomId: string): Promise<any> {
    if (!this.cookies.buvid3) {
      const buvid3 = await this.getBuvid3();
      if (buvid3) {
        this.mergeCookies({ buvid3 });
      }
    }
    const { signed } = await this.wbiSign({ id: roomId, type: 0 });
    return this.request('GET', 'https://api.live.bilibili.com/xlive/web-room/v1/index/getDanmuInfo', {
      params: signed
    });
  }

  async sendDanmu(roomId: string, msg: string, csrf: string): Promise<any> {
    const { query } = await this.wbiSign({ web_location: 444.8 });
    return this.request('POST', `https://api.live.bilibili.com/msg/send?${query}`, {
      data: {
        color: 16777215,
        fontsize: 25,
        mode: 1,
        bubble: 0,
        msg,
        csrf_token: csrf,
        csrf,
        roomid: Number(roomId),
        rnd: Math.floor(Date.now() / 1000)
      }
    });
  }
}

function stringifyRecord(input: Record<string, unknown>): Record<string, string> {
  return Object.entries(input).reduce<Record<string, string>>((acc, [key, value]) => {
    if (value !== undefined && value !== null) {
      acc[key] = String(value);
    }
    return acc;
  }, {});
}
