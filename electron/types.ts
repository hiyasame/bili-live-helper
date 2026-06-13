export type ApiResult<T = unknown> =
  | { code: 0; data?: T; msg?: string }
  | { code: number; data?: T; msg?: string; qr?: string };

export interface UserInfo {
  uid: string;
  uname: string;
  face: string;
  roomId: string;
  csrf: string;
  level?: number;
  follower?: number;
  lastTitle?: string;
  lastAreaId?: string;
  lastAreaName?: string[];
}

export interface SavedUser extends UserInfo {
  cookie: string;
}

export interface AppConfig {
  users: Record<string, SavedUser>;
  currentUid: string | null;
  theme: 'system' | 'light' | 'dark';
  notifyDanmu: boolean;
  autoConnectDanmu: boolean;
}

export interface SessionState {
  uid: number;
  roomId: string;
  csrf: string;
  currentAreaId: string | null;
  currentAreaNames: string[];
  isLive: boolean;
}

export interface StreamEndpoint {
  addr: string;
  code: string;
}

export interface StreamInfo {
  rtmp1: StreamEndpoint;
  rtmp2: StreamEndpoint;
  srt: StreamEndpoint;
}

export interface LiveStatus {
  isLive: boolean;
  stream?: StreamInfo;
}

export interface DanmuMessage {
  id: string;
  type: 'danmu' | 'interact' | 'gift' | 'system';
  uid?: number | string;
  uname?: string;
  face?: string;
  msg: string;
  giftName?: string;
  num?: number;
  action?: string;
  time: number;
}

export interface PartitionOption {
  parent: string;
  name: string;
  id: string;
  label: string;
  pinyin?: string;
}

export interface LoginQrData {
  url: string;
  qrcode_key: string;
}
