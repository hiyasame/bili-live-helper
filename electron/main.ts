import { app, BrowserWindow, Menu, nativeImage, Notification, Tray, ipcMain, nativeTheme } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import { PNG } from 'pngjs';
import { BiliApi } from './biliApi';
import { DanmuClient } from './danmuClient';
import type {
  ApiResult,
  AppConfig,
  DanmuMessage,
  LiveStatus,
  PartitionOption,
  SavedUser,
  SessionState,
  StreamInfo
} from './types';

const defaultConfig: AppConfig = {
  users: {},
  currentUid: null,
  theme: 'system',
  notifyDanmu: true,
  autoConnectDanmu: true
};

class LocalStore {
  private filePath: string;
  private data: AppConfig;

  constructor(filePath: string) {
    this.filePath = filePath;
    this.data = this.read();
  }

  get<K extends keyof AppConfig>(key: K): AppConfig[K] {
    return this.data[key];
  }

  set<K extends keyof AppConfig>(key: K, value: AppConfig[K]): void {
    this.data[key] = value;
    this.write();
  }

  private read(): AppConfig {
    try {
      if (fs.existsSync(this.filePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as Partial<AppConfig>;
        return {
          ...defaultConfig,
          ...parsed,
          users: parsed.users ?? {}
        };
      }
    } catch {
      // Fall through to a clean config if the file is invalid.
    }
    return structuredClone(defaultConfig);
  }

  private write(): void {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    fs.writeFileSync(this.filePath, JSON.stringify(this.data, null, 2), 'utf8');
  }
}

let store: LocalStore;

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let api = new BiliApi();
let danmuClient: DanmuClient | null = null;
let partitions: PartitionOption[] = [];
let liveStatus: LiveStatus = { isLive: false };
let isQuitting = false;
let startLiveInFlight = false;
let lastStartLiveAttemptAt = 0;

const state: SessionState = {
  uid: 0,
  roomId: '',
  csrf: '',
  currentAreaId: null,
  currentAreaNames: [],
  isLive: false
};

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
}

app.on('second-instance', () => showMainWindow());

if (process.platform === 'darwin') {
  app.dock.hide();
}

function getDistPath(...parts: string[]): string {
  return path.join(__dirname, '..', ...parts);
}

function getPreloadPath(): string {
  return path.join(__dirname, 'preload.js');
}

function getAssetPath(...parts: string[]): string {
  return path.join(__dirname, '..', 'assets', ...parts);
}

function loadCurrentUser(): void {
  const currentUid = store.get('currentUid');
  const users = store.get('users') ?? {};
  const user = currentUid ? users[currentUid] : null;
  if (!user) {
    api = new BiliApi();
    Object.assign(state, {
      uid: 0,
      roomId: '',
      csrf: '',
      currentAreaId: null,
      currentAreaNames: [],
      isLive: false
    });
    return;
  }

  api = new BiliApi(user.cookie);
  Object.assign(state, {
    uid: Number(user.uid),
    roomId: user.roomId,
    csrf: user.csrf,
    currentAreaId: user.lastAreaId || null,
    currentAreaNames: user.lastAreaName ?? [],
    isLive: liveStatus.isLive
  });
}

function currentUser(): SavedUser | null {
  const currentUid = store.get('currentUid');
  const users = store.get('users') ?? {};
  return currentUid ? users[currentUid] ?? null : null;
}

function saveCurrentUser(update: Partial<SavedUser>): void {
  const user = currentUser();
  if (!user) {
    return;
  }
  const users = store.get('users') ?? {};
  users[user.uid] = { ...user, ...update };
  store.set('users', users);
}

function createTrayIcon(): Electron.NativeImage {
  const pointSize = 18;
  const scaleFactor = 2;
  const width = pointSize * scaleFactor;
  const height = pointSize * scaleFactor;
  const png = new PNG({ width, height });
  const data = png.data;

  const setAlpha = (x: number, y: number, alpha: number) => {
    if (x < 0 || y < 0 || x >= width || y >= height) {
      return;
    }
    const offset = (y * width + x) * 4;
    data[offset] = 255;
    data[offset + 1] = 255;
    data[offset + 2] = 255;
    data[offset + 3] = alpha;
  };

  const fillCircle = (cx: number, cy: number, radius: number, alpha: number) => {
    const minX = Math.floor(cx - radius);
    const maxX = Math.ceil(cx + radius);
    const minY = Math.floor(cy - radius);
    const maxY = Math.ceil(cy + radius);
    for (let y = minY; y <= maxY; y += 1) {
      for (let x = minX; x <= maxX; x += 1) {
        if ((x - cx) ** 2 + (y - cy) ** 2 <= radius ** 2) {
          setAlpha(x, y, alpha);
        }
      }
    }
  };

  const fillRoundedRect = (x: number, y: number, w: number, h: number, radius: number, alpha: number) => {
    for (let py = y; py < y + h; py += 1) {
      for (let px = x; px < x + w; px += 1) {
        const rx = px < x + radius ? x + radius : px >= x + w - radius ? x + w - radius - 1 : px;
        const ry = py < y + radius ? y + radius : py >= y + h - radius ? y + h - radius - 1 : py;
        if ((px - rx) ** 2 + (py - ry) ** 2 <= radius ** 2) {
          setAlpha(px, py, alpha);
        }
      }
    }
  };

  const drawLine = (x1: number, y1: number, x2: number, y2: number, thickness: number, alpha: number) => {
    const minX = Math.floor(Math.min(x1, x2) - thickness);
    const maxX = Math.ceil(Math.max(x1, x2) + thickness);
    const minY = Math.floor(Math.min(y1, y2) - thickness);
    const maxY = Math.ceil(Math.max(y1, y2) + thickness);
    const dx = x2 - x1;
    const dy = y2 - y1;
    const lenSq = dx * dx + dy * dy;
    for (let y = minY; y <= maxY; y += 1) {
      for (let x = minX; x <= maxX; x += 1) {
        const t = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / lenSq));
        const px = x1 + t * dx;
        const py = y1 + t * dy;
        if ((x - px) ** 2 + (y - py) ** 2 <= thickness ** 2) {
          setAlpha(x, y, alpha);
        }
      }
    }
  };

  const s = scaleFactor;
  // Bilibili-style TV silhouette: diagonal antennae, rounded body, screen cutout, two eyes.
  drawLine(6 * s, 5 * s, 3 * s, 2 * s, 0.9 * s, 255);
  drawLine(12 * s, 5 * s, 15 * s, 2 * s, 0.9 * s, 255);
  fillRoundedRect(2 * s, 5 * s, 14 * s, 11 * s, 3 * s, 255);
  fillRoundedRect(4 * s, 8 * s, 10 * s, 6 * s, 1.8 * s, 0);
  fillCircle(7 * s, 11 * s, 1.05 * s, 255);
  fillCircle(11 * s, 11 * s, 1.05 * s, 255);

  const image = nativeImage.createFromBuffer(PNG.sync.write(png)).resize({ width: pointSize, height: pointSize });
  image.setTemplateImage(true);
  return image;
}

function buildTrayMenu(): void {
  if (!tray) {
    return;
  }
  const user = currentUser();
  const template: Electron.MenuItemConstructorOptions[] = [
    {
      label: user ? `${user.uname} · ${user.roomId}` : '未登录',
      enabled: false
    },
    { type: 'separator' },
    {
      label: '打开面板',
      click: () => showMainWindow()
    },
    {
      label: liveStatus.isLive ? '正在直播' : '开始直播',
      enabled: Boolean(user && !liveStatus.isLive && state.currentAreaId),
      click: async () => {
        const targetUser = currentUser();
        if (!targetUser || !state.currentAreaId) {
          showMainWindow();
          return;
        }
        const title = targetUser.lastTitle || '直播';
        await startLive({ title, areaId: state.currentAreaId });
      }
    },
    {
      label: '停止直播',
      enabled: Boolean(user && liveStatus.isLive),
      click: () => {
        void stopLive();
      }
    },
    {
      label: danmuClient?.isRunning ? '断开弹幕' : '连接弹幕',
      enabled: Boolean(user),
      click: () => {
        if (danmuClient?.isRunning) {
          void stopDanmu();
        } else {
          void startDanmu();
        }
      }
    },
    { type: 'separator' },
    {
      label: store.get('notifyDanmu') ? '关闭弹幕通知' : '开启弹幕通知',
      click: () => {
        store.set('notifyDanmu', !store.get('notifyDanmu'));
        buildTrayMenu();
        broadcastStateChanged();
      }
    },
    { type: 'separator' },
    {
      label: '退出',
      click: () => {
        isQuitting = true;
        app.quit();
      }
    }
  ];
  tray.setContextMenu(Menu.buildFromTemplate(template));
}

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1020,
    height: 700,
    minWidth: 720,
    minHeight: 500,
    show: false,
    title: 'Bili Live Helper',
    icon: getAssetPath('bilibili.icns'),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#111214' : '#f6f7f8',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 14, y: 14 },
    webPreferences: {
      preload: getPreloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  win.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault();
      win.hide();
    }
  });

  if (process.env.VITE_DEV_SERVER_URL) {
    void win.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    void win.loadFile(getDistPath('dist', 'index.html'));
  }

  return win;
}

function showMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    mainWindow = createWindow();
  }
  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
    mainWindow?.focus();
  });
  if (mainWindow.isVisible()) {
    mainWindow.focus();
  } else {
    mainWindow.show();
  }
}

function broadcastStateChanged(): void {
  BrowserWindow.getAllWindows().forEach((win) => {
    win.webContents.send('app:state-changed');
  });
  buildTrayMenu();
}

function sendDanmuToRenderer(message: DanmuMessage): void {
  BrowserWindow.getAllWindows().forEach((win) => {
    win.webContents.send('danmu:message', message);
  });
}

function notifyDanmu(message: DanmuMessage): void {
  if (!store.get('notifyDanmu') || message.type !== 'danmu' || !message.msg) {
    return;
  }
  if (!Notification.isSupported()) {
    return;
  }
  new Notification({
    title: message.uname || '弹幕',
    body: message.msg,
    silent: false
  }).show();
}

function normalizeStreamInfo(data: any): StreamInfo {
  const rtmp = data?.rtmp ?? {};
  const protocols = Array.isArray(data?.protocols) ? data.protocols : [];
  const rtmp2 = protocols.find((item: any) => item?.protocol === 'rtmp' && item.addr && item.code) ?? {};
  const srt = protocols.find((item: any) => item?.protocol === 'srt' && item.addr && item.code) ?? {};
  return {
    rtmp1: { addr: rtmp.addr ?? '', code: rtmp.code ?? '' },
    rtmp2: { addr: rtmp2.addr ?? '', code: rtmp2.code ?? '' },
    srt: { addr: srt.addr ?? '', code: srt.code ?? '' }
  };
}

async function ensureLoggedIn(): Promise<SavedUser> {
  const user = currentUser();
  if (!user) {
    throw new Error('请先登录');
  }
  return user;
}

async function getPartitions(): Promise<ApiResult<PartitionOption[]>> {
  const res = await api.getAreaList();
  if (res.code !== 0) {
    return { code: -1, msg: res.msg || res.message || '分区获取失败' };
  }
  partitions = [];
  for (const parent of res.data ?? []) {
    for (const item of parent.list ?? []) {
      partitions.push({
        parent: parent.name,
        name: item.name,
        id: String(item.id),
        label: `${parent.name} / ${item.name}`,
        pinyin: item.pinyin ?? ''
      });
    }
  }
  return { code: 0, data: partitions };
}

async function updateArea(areaId: string): Promise<ApiResult> {
  const user = await ensureLoggedIn();
  const target = partitions.find((item) => item.id === areaId);
  const res = await api.updateArea(user.roomId, areaId, state.csrf);
  if (res.code !== 0) {
    return { code: -1, msg: res.msg || res.message || '分区更新失败' };
  }
  state.currentAreaId = areaId;
  state.currentAreaNames = target ? [target.parent, target.name] : [];
  saveCurrentUser({ lastAreaId: areaId, lastAreaName: state.currentAreaNames });
  broadcastStateChanged();
  return { code: 0 };
}

async function startLive(payload: { title: string; areaId: string }): Promise<ApiResult<StreamInfo>> {
  const now = Date.now();
  if (startLiveInFlight) {
    return { code: -1, msg: '正在开播，请稍候' };
  }
  if (now - lastStartLiveAttemptAt < 5000) {
    return { code: -1, msg: '开播操作太快，请稍后再试' };
  }

  startLiveInFlight = true;
  lastStartLiveAttemptAt = now;

  const user = await ensureLoggedIn();
  try {
    if (!payload.title.trim()) {
      return { code: -1, msg: '直播标题不能为空' };
    }
    if (!payload.areaId) {
      return { code: -1, msg: '请选择直播分区' };
    }

    const titleRes = await api.updateTitle(user.roomId, payload.title.trim(), state.csrf);
    if (titleRes.code !== 0) {
      return { code: -1, msg: titleRes.msg || titleRes.message || '标题更新失败' };
    }

    const target = partitions.find((item) => item.id === payload.areaId);
    state.currentAreaId = payload.areaId;
    state.currentAreaNames = target ? [target.parent, target.name] : state.currentAreaNames;
    saveCurrentUser({ lastTitle: payload.title.trim(), lastAreaId: payload.areaId, lastAreaName: state.currentAreaNames });

    const res = await api.startLive(user.roomId, payload.areaId, state.csrf);
    if (res.code === 0) {
      const stream = normalizeStreamInfo(res.data);
      liveStatus = { isLive: true, stream };
      state.isLive = true;
      broadcastStateChanged();
      if (store.get('autoConnectDanmu')) {
        void startDanmu();
      }
      return { code: 0, data: stream };
    }

    if (res.code === 60024) {
      return { code: 60024, qr: res.data?.qr, msg: '需要人脸认证' };
    }
    if (res.code === 60043) {
      return {
        code: 60043,
        qr: `https://www.bilibili.com/blackboard/live/face-auth-middle.html?source_event=400&mid=${state.uid}`,
        msg: '需要人脸认证'
      };
    }
    return { code: -1, msg: res.msg || res.message || '开播失败' };
  } finally {
    startLiveInFlight = false;
  }
}

async function stopLive(): Promise<ApiResult> {
  const user = await ensureLoggedIn();
  const res = await api.stopLive(user.roomId, state.csrf);
  if (res.code !== 0) {
    return { code: -1, msg: res.msg || res.message || '停止直播失败' };
  }
  liveStatus = { isLive: false };
  state.isLive = false;
  broadcastStateChanged();
  return { code: 0 };
}

async function startDanmu(): Promise<ApiResult> {
  const user = await ensureLoggedIn();
  if (danmuClient?.isRunning) {
    return { code: 0 };
  }
  danmuClient = new DanmuClient({
    api,
    roomId: user.roomId,
    uid: Number(user.uid)
  });
  danmuClient.on('message', (message: DanmuMessage) => {
    sendDanmuToRenderer(message);
    notifyDanmu(message);
  });
  await danmuClient.start();
  buildTrayMenu();
  return { code: 0 };
}

async function stopDanmu(): Promise<ApiResult> {
  if (danmuClient) {
    await danmuClient.stop();
    danmuClient = null;
  }
  buildTrayMenu();
  return { code: 0 };
}

function registerIpc(): void {
  ipcMain.handle('app:get-state', async () => ({
    code: 0,
    data: {
      user: currentUser(),
      config: {
        theme: store.get('theme'),
        notifyDanmu: store.get('notifyDanmu'),
        autoConnectDanmu: store.get('autoConnectDanmu')
      },
      live: liveStatus,
      session: state,
      danmuRunning: Boolean(danmuClient?.isRunning)
    }
  }));

  ipcMain.handle('app:set-theme', (_event, theme: AppConfig['theme']) => {
    store.set('theme', theme);
    nativeTheme.themeSource = theme;
    broadcastStateChanged();
    return { code: 0 };
  });

  ipcMain.handle('app:set-notify-danmu', (_event, enabled: boolean) => {
    store.set('notifyDanmu', Boolean(enabled));
    broadcastStateChanged();
    return { code: 0 };
  });

  ipcMain.handle('app:open-window', () => {
    showMainWindow();
    return { code: 0 };
  });

  ipcMain.handle('app:quit', () => {
    isQuitting = true;
    app.quit();
  });

  ipcMain.handle('auth:get-login-qr', async () => {
    try {
      const data = await api.getLoginQr();
      return { code: 0, data };
    } catch (error) {
      return { code: -1, msg: errorMessage(error) };
    }
  });

  ipcMain.handle('auth:poll-login-qr', async (_event, key: string) => {
    try {
      const result = await api.pollLoginQr(key);
      if (result.code !== 0) {
        return { code: result.code, msg: result.message };
      }
      api.setCookie(result.cookies ?? {});
      const user = await api.fetchLoggedInUser();
      const users = store.get('users') ?? {};
      const existing = users[user.uid];
      users[user.uid] = {
        ...user,
        lastTitle: existing?.lastTitle ?? '',
        lastAreaId: existing?.lastAreaId ?? '',
        lastAreaName: existing?.lastAreaName ?? []
      };
      store.set('users', users);
      store.set('currentUid', user.uid);
      loadCurrentUser();
      await getPartitions().catch(() => undefined);
      broadcastStateChanged();
      return { code: 0, data: users[user.uid] };
    } catch (error) {
      return { code: -1, msg: errorMessage(error) };
    }
  });

  ipcMain.handle('auth:logout', async () => {
    await stopDanmu();
    const uid = store.get('currentUid');
    const users = store.get('users') ?? {};
    if (uid) {
      delete users[uid];
    }
    store.set('users', users);
    store.set('currentUid', null);
    liveStatus = { isLive: false };
    loadCurrentUser();
    broadcastStateChanged();
    return { code: 0 };
  });

  ipcMain.handle('user:refresh', async () => {
    try {
      const user = await api.fetchLoggedInUser();
      const users = store.get('users') ?? {};
      const existing = users[user.uid];
      users[user.uid] = { ...existing, ...user };
      store.set('users', users);
      store.set('currentUid', user.uid);
      loadCurrentUser();
      broadcastStateChanged();
      return { code: 0, data: users[user.uid] };
    } catch (error) {
      return { code: -1, msg: errorMessage(error) };
    }
  });

  ipcMain.handle('live:get-partitions', async () => getPartitions().catch((error) => ({ code: -1, msg: errorMessage(error) })));
  ipcMain.handle('live:update-title', async (_event, title: string) => {
    try {
      const user = await ensureLoggedIn();
      const res = await api.updateTitle(user.roomId, title, state.csrf);
      if (res.code !== 0) {
        return { code: -1, msg: res.msg || res.message || '标题更新失败' };
      }
      saveCurrentUser({ lastTitle: title });
      broadcastStateChanged();
      return { code: 0 };
    } catch (error) {
      return { code: -1, msg: errorMessage(error) };
    }
  });
  ipcMain.handle('live:update-area', async (_event, areaId: string) =>
    updateArea(areaId).catch((error) => ({ code: -1, msg: errorMessage(error) }))
  );
  ipcMain.handle('live:start', async (_event, payload: { title: string; areaId: string }) =>
    startLive(payload).catch((error) => ({ code: -1, msg: errorMessage(error) }))
  );
  ipcMain.handle('live:stop', async () => stopLive().catch((error) => ({ code: -1, msg: errorMessage(error) })));

  ipcMain.handle('danmu:start', async () => startDanmu().catch((error) => ({ code: -1, msg: errorMessage(error) })));
  ipcMain.handle('danmu:stop', async () => stopDanmu().catch((error) => ({ code: -1, msg: errorMessage(error) })));
  ipcMain.handle('danmu:send', async (_event, message: string) => {
    try {
      const user = await ensureLoggedIn();
      const res = await api.sendDanmu(user.roomId, message, state.csrf);
      if (res.code === 0) {
        return { code: 0, msg: '发送成功' };
      }
      const msgMap: Record<number, string> = {
        [-101]: '未登录',
        [-400]: '参数错误',
        10031: '发送频率过高',
        1003212: '超出限制长度'
      };
      return { code: res.code ?? -1, msg: msgMap[res.code] ?? res.msg ?? res.message ?? '发送失败' };
    } catch (error) {
      return { code: -1, msg: errorMessage(error) };
    }
  });
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

app.whenReady().then(async () => {
  store = new LocalStore(path.join(app.getPath('userData'), 'config.json'));
  nativeTheme.themeSource = store.get('theme');
  loadCurrentUser();
  registerIpc();
  tray = new Tray(createTrayIcon());
  tray.setToolTip('Bili Live Helper');
  tray.on('click', () => tray?.popUpContextMenu());
  buildTrayMenu();
  mainWindow = createWindow();
  await getPartitions().catch(() => undefined);

  app.on('activate', () => {
    showMainWindow();
  });
});

app.on('before-quit', async () => {
  isQuitting = true;
  await stopDanmu();
});

app.on('window-all-closed', () => {});
