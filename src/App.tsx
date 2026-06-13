import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  Bell,
  BellOff,
  Check,
  Copy,
  Eye,
  EyeOff,
  LogOut,
  MessageSquare,
  Moon,
  Play,
  Power,
  Radio,
  RefreshCcw,
  Search,
  Send,
  Settings,
  Square,
  Sun,
  UserRound,
  Wifi,
  WifiOff
} from 'lucide-react';
import bilibiliIconUrl from './assets/bilibili.png';
import type { AppState, DanmuMessage, IpcResult, PartitionOption, StreamInfo } from './types';

const emptyState: AppState = {
  user: null,
  config: {
    theme: 'system',
    notifyDanmu: true,
    autoConnectDanmu: true
  },
  live: {
    isLive: false
  },
  session: {
    currentAreaId: null,
    currentAreaNames: []
  },
  danmuRunning: false
};

type View = 'live' | 'danmu' | 'settings';
type NoticeBody = { type: 'ok' | 'error' | 'info'; text: string };
type Notice = NoticeBody | null;

export function App() {
  const [state, setState] = useState<AppState>(emptyState);
  const [view, setView] = useState<View>('live');
  const [partitions, setPartitions] = useState<PartitionOption[]>([]);
  const [title, setTitle] = useState('');
  const [areaQuery, setAreaQuery] = useState('');
  const [selectedAreaId, setSelectedAreaId] = useState('');
  const [messages, setMessages] = useState<DanmuMessage[]>([]);
  const [notice, setNotice] = useState<Notice>(null);
  const [loginQr, setLoginQr] = useState<{ image: string; key: string; status: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const [faceQr, setFaceQr] = useState<string | null>(null);
  const pollTimer = useRef<number | null>(null);

  const showNotice = useCallback((type: NoticeBody['type'], text: string) => {
    setNotice({ type, text });
    window.setTimeout(() => setNotice(null), 2600);
  }, []);

  const loadState = useCallback(async () => {
    const res = (await window.biliLive.getAppState()) as IpcResult<AppState>;
    if (res.code === 0 && res.data) {
      setState(res.data);
      setTitle((prev) => prev || res.data?.user?.lastTitle || '');
      setSelectedAreaId((prev) => prev || res.data?.user?.lastAreaId || res.data?.session.currentAreaId || '');
    }
  }, []);

  const loadPartitions = useCallback(async () => {
    const res = (await window.biliLive.getPartitions()) as IpcResult<PartitionOption[]>;
    if (res.code === 0 && res.data) {
      setPartitions(res.data);
    } else if (res.msg) {
      showNotice('error', res.msg);
    }
  }, [showNotice]);

  useEffect(() => {
    void loadState();
    void loadPartitions();
    const offState = window.biliLive.onStateChanged(() => {
      void loadState();
    });
    const offDanmu = window.biliLive.onDanmuMessage((message) => {
      setMessages((current) => [...current.slice(-199), message]);
    });
    return () => {
      offState();
      offDanmu();
    };
  }, [loadPartitions, loadState]);

  useEffect(() => {
    document.documentElement.dataset.theme = state.config.theme;
  }, [state.config.theme]);

  const startLogin = async () => {
    setLoading(true);
    try {
      const res = (await window.biliLive.getLoginQr()) as IpcResult<{ url: string; qrcode_key: string }>;
      if (res.code !== 0 || !res.data) {
        showNotice('error', res.msg || '二维码获取失败');
        return;
      }
      const image = await QRCode.toDataURL(res.data.url, { width: 192, margin: 1 });
      setLoginQr({ image, key: res.data.qrcode_key, status: '等待扫码' });
      if (pollTimer.current) {
        window.clearInterval(pollTimer.current);
      }
      pollTimer.current = window.setInterval(async () => {
        const status = (await window.biliLive.pollLoginQr(res.data!.qrcode_key)) as IpcResult;
        if (status.code === 0) {
          if (pollTimer.current) {
            window.clearInterval(pollTimer.current);
            pollTimer.current = null;
          }
          setLoginQr(null);
          await loadState();
          await loadPartitions();
          showNotice('ok', '登录成功');
        } else if (status.code === 86090) {
          setLoginQr((current) => (current ? { ...current, status: '已扫码，等待确认' } : current));
        } else if (status.code === 86038) {
          if (pollTimer.current) {
            window.clearInterval(pollTimer.current);
            pollTimer.current = null;
          }
          setLoginQr((current) => (current ? { ...current, status: '二维码已过期' } : current));
        }
      }, 1500);
    } finally {
      setLoading(false);
    }
  };

  const logout = async () => {
    await window.biliLive.logout();
    setMessages([]);
    setTitle('');
    setSelectedAreaId('');
    await loadState();
  };

  const selectedArea = useMemo(
    () => partitions.find((partition) => partition.id === selectedAreaId),
    [partitions, selectedAreaId]
  );

  const filteredPartitions = useMemo(() => {
    const query = areaQuery.trim().toLowerCase();
    if (!query) {
      return partitions.slice(0, 24);
    }
    return partitions
      .filter((item) => {
        const text = `${item.parent} ${item.name} ${item.label} ${item.pinyin ?? ''}`.toLowerCase();
        return text.includes(query);
      })
      .slice(0, 36);
  }, [areaQuery, partitions]);

  const startLive = async () => {
    setLoading(true);
    try {
      const res = (await window.biliLive.startLive({ title, areaId: selectedAreaId })) as IpcResult<StreamInfo>;
      if (res.code === 0) {
        await loadState();
        showNotice('ok', '已开始直播');
      } else if ((res.code === 60024 || res.code === 60043) && res.qr) {
        setFaceQr(await QRCode.toDataURL(res.qr, { width: 220, margin: 2 }));
      } else {
        showNotice('error', res.msg || '开播失败');
      }
    } finally {
      setLoading(false);
    }
  };

  const stopLive = async () => {
    setLoading(true);
    try {
      const res = (await window.biliLive.stopLive()) as IpcResult;
      if (res.code === 0) {
        await loadState();
        showNotice('ok', '已停止直播');
      } else {
        showNotice('error', res.msg || '停止直播失败');
      }
    } finally {
      setLoading(false);
    }
  };

  const updateTitle = async () => {
    const res = (await window.biliLive.updateTitle(title)) as IpcResult;
    if (res.code === 0) {
      showNotice('ok', '标题已更新');
      await loadState();
    } else {
      showNotice('error', res.msg || '标题更新失败');
    }
  };

  const updateArea = async () => {
    const res = (await window.biliLive.updateArea(selectedAreaId)) as IpcResult;
    if (res.code === 0) {
      showNotice('ok', '分区已更新');
      await loadState();
    } else {
      showNotice('error', res.msg || '分区更新失败');
    }
  };

  const connectDanmu = async () => {
    const res = (await window.biliLive.startDanmu()) as IpcResult;
    if (res.code === 0) {
      await loadState();
    } else {
      showNotice('error', res.msg || '弹幕连接失败');
    }
  };

  const disconnectDanmu = async () => {
    await window.biliLive.stopDanmu();
    await loadState();
  };

  const sendDanmu = async (message: string) => {
    const res = (await window.biliLive.sendDanmu(message)) as IpcResult;
    if (res.code !== 0) {
      showNotice('error', res.msg || '发送失败');
      return false;
    }
    return true;
  };

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <img className="brand-mark" src={bilibiliIconUrl} alt="" />
          <div>
            <div className="brand-title">Bili Live</div>
            <div className="brand-subtitle">Tray Helper</div>
          </div>
        </div>

        <AccountBlock state={state} loading={loading} onLogin={startLogin} onLogout={logout} />

        <nav className="nav">
          <button className={view === 'live' ? 'active' : ''} onClick={() => setView('live')}>
            <Radio size={17} /> 直播
          </button>
          <button className={view === 'danmu' ? 'active' : ''} onClick={() => setView('danmu')}>
            <MessageSquare size={17} /> 弹幕
          </button>
          <button className={view === 'settings' ? 'active' : ''} onClick={() => setView('settings')}>
            <Settings size={17} /> 设置
          </button>
        </nav>

        <div className="sidebar-status">
          <StatusPill active={state.live.isLive} activeText="直播中" inactiveText="未开播" />
          <StatusPill active={state.danmuRunning} activeText="弹幕已连接" inactiveText="弹幕未连接" />
        </div>
      </aside>

      <section className="workspace">
        {notice && <div className={`toast ${notice.type}`}>{notice.text}</div>}

        {view === 'live' && (
          <LiveView
            state={state}
            title={title}
            setTitle={setTitle}
            selectedArea={selectedArea}
            selectedAreaId={selectedAreaId}
            setSelectedAreaId={setSelectedAreaId}
            areaQuery={areaQuery}
            setAreaQuery={setAreaQuery}
            partitions={filteredPartitions}
            loading={loading}
            onStart={startLive}
            onStop={stopLive}
            onUpdateTitle={updateTitle}
            onUpdateArea={updateArea}
            onCopy={(text) => {
              void navigator.clipboard.writeText(text);
              showNotice('ok', '已复制');
            }}
          />
        )}

        {view === 'danmu' && (
          <DanmuView
            messages={messages}
            running={state.danmuRunning}
            onConnect={connectDanmu}
            onDisconnect={disconnectDanmu}
            onSend={sendDanmu}
          />
        )}

        {view === 'settings' && (
          <SettingsView
            theme={state.config.theme}
            notifyDanmu={state.config.notifyDanmu}
            onTheme={async (theme) => {
              await window.biliLive.setTheme(theme);
              await loadState();
            }}
            onNotify={async (enabled) => {
              await window.biliLive.setNotifyDanmu(enabled);
              await loadState();
            }}
          />
        )}
      </section>

      {loginQr && (
        <Modal onClose={() => setLoginQr(null)}>
          <div className="qr-dialog">
            <h2>扫码登录</h2>
            <div className="qr-box">
              <img src={loginQr.image} alt="Bilibili login QR" />
            </div>
            <p>{loginQr.status}</p>
            <button className="button secondary" onClick={startLogin}>
              <RefreshCcw size={16} /> 刷新
            </button>
          </div>
        </Modal>
      )}

      {faceQr && (
        <Modal onClose={() => setFaceQr(null)}>
          <div className="qr-dialog">
            <h2>人脸认证</h2>
            <div className="qr-box">
              <img src={faceQr} alt="Face verification QR" />
            </div>
            <button className="button primary" onClick={() => setFaceQr(null)}>
              <Check size={16} /> 完成
            </button>
          </div>
        </Modal>
      )}
    </main>
  );
}

function AccountBlock({
  state,
  loading,
  onLogin,
  onLogout
}: {
  state: AppState;
  loading: boolean;
  onLogin: () => void;
  onLogout: () => void;
}) {
  if (!state.user) {
    return (
      <div className="account-block empty">
        <div className="avatar-placeholder compact">
          <UserRound size={22} />
        </div>
        <button className="button primary full" disabled={loading} onClick={onLogin}>
          登录
        </button>
      </div>
    );
  }

  return (
    <div className="account-block">
      <img src={state.user.face} alt="" className="avatar" referrerPolicy="no-referrer" />
      <div className="account-meta">
        <div className="account-name">{state.user.uname}</div>
        <div className="account-room">房间 {state.user.roomId}</div>
      </div>
      <button className="icon-button" title="退出登录" onClick={onLogout}>
        <LogOut size={16} />
      </button>
    </div>
  );
}

function StatusPill({ active, activeText, inactiveText }: { active: boolean; activeText: string; inactiveText: string }) {
  return <span className={`status-pill ${active ? 'active' : ''}`}>{active ? activeText : inactiveText}</span>;
}

function LiveView(props: {
  state: AppState;
  title: string;
  setTitle: (value: string) => void;
  selectedArea?: PartitionOption;
  selectedAreaId: string;
  setSelectedAreaId: (value: string) => void;
  areaQuery: string;
  setAreaQuery: (value: string) => void;
  partitions: PartitionOption[];
  loading: boolean;
  onStart: () => void;
  onStop: () => void;
  onUpdateTitle: () => void;
  onUpdateArea: () => void;
  onCopy: (text: string) => void;
}) {
  return (
    <div className="view-grid">
      <section className="panel live-config">
        <div className="panel-heading">
          <div>
            <h1>直播控制</h1>
            <p>{props.state.live.isLive ? 'OBS 推流信息已生成' : '设置标题和分区后开播'}</p>
          </div>
          <StatusPill active={props.state.live.isLive} activeText="ON AIR" inactiveText="OFF AIR" />
        </div>

        <label className="field">
          <span>直播标题</span>
          <div className="field-row">
            <input value={props.title} onChange={(event) => props.setTitle(event.target.value)} placeholder="输入直播标题" />
            <button className="button secondary compact" onClick={props.onUpdateTitle} disabled={!props.state.user}>
              更新
            </button>
          </div>
        </label>

        <div className="field">
          <span>直播分区</span>
          <div className="search-box">
            <Search size={16} />
            <input
              value={props.areaQuery}
              onChange={(event) => props.setAreaQuery(event.target.value)}
              placeholder={props.selectedArea?.label || '搜索分区'}
            />
          </div>
          <div className="area-list">
            {props.partitions.map((partition) => (
              <button
                key={partition.id}
                className={partition.id === props.selectedAreaId ? 'selected' : ''}
                onClick={() => props.setSelectedAreaId(partition.id)}
              >
                <span>{partition.name}</span>
                <small>{partition.parent}</small>
              </button>
            ))}
          </div>
          <button className="button secondary compact" onClick={props.onUpdateArea} disabled={!props.state.user || !props.selectedAreaId}>
            同步分区
          </button>
        </div>

        <div className="primary-actions">
          {props.state.live.isLive ? (
            <button className="button danger large" onClick={props.onStop} disabled={props.loading}>
              <Square size={18} /> 停止直播
            </button>
          ) : (
            <button
              className="button primary large"
              onClick={props.onStart}
              disabled={props.loading || !props.state.user || !props.title || !props.selectedAreaId}
            >
              <Play size={18} /> 开始直播
            </button>
          )}
        </div>
      </section>

      <StreamPanel live={props.state.live} onCopy={props.onCopy} />
    </div>
  );
}

function StreamPanel({ live, onCopy }: { live: AppState['live']; onCopy: (text: string) => void }) {
  const [tab, setTab] = useState<keyof StreamInfo>('rtmp1');
  const [showCode, setShowCode] = useState(false);
  const stream = live.stream?.[tab];

  return (
    <section className="panel stream-panel">
      <div className="panel-heading">
        <div>
          <h1>推流信息</h1>
          <p>{live.isLive ? '复制到 OBS 的服务器和串流密钥' : '开播后显示'}</p>
        </div>
      </div>

      <div className="tabs">
        {(['rtmp1', 'rtmp2', 'srt'] as const).map((item) => (
          <button key={item} className={tab === item ? 'active' : ''} onClick={() => setTab(item)}>
            {item.toUpperCase()}
          </button>
        ))}
      </div>

      <CopyField label="服务器地址" value={stream?.addr ?? ''} visible onCopy={onCopy} />
      <CopyField label="推流码" value={stream?.code ?? ''} visible={showCode} onCopy={onCopy} />

      <button className="button secondary compact ghost" onClick={() => setShowCode((value) => !value)} disabled={!stream?.code}>
        {showCode ? <EyeOff size={16} /> : <Eye size={16} />}
        {showCode ? '隐藏推流码' : '显示推流码'}
      </button>
    </section>
  );
}

function CopyField({
  label,
  value,
  visible,
  onCopy
}: {
  label: string;
  value: string;
  visible: boolean;
  onCopy: (text: string) => void;
}) {
  const [copied, setCopied] = useState(false);
  const display = value ? (visible ? value : '••••••••••••••••••••••••') : '暂无数据';
  return (
    <label className="field">
      <span>{label}</span>
      <div className="copy-row">
        <input value={display} readOnly className="mono" />
        <button
          className="icon-button copy"
          title="复制"
          disabled={!value}
          onClick={() => {
            onCopy(value);
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1200);
          }}
        >
          {copied ? <Check size={16} /> : <Copy size={16} />}
        </button>
      </div>
    </label>
  );
}

function DanmuView({
  messages,
  running,
  onConnect,
  onDisconnect,
  onSend
}: {
  messages: DanmuMessage[];
  running: boolean;
  onConnect: () => void;
  onDisconnect: () => void;
  onSend: (message: string) => Promise<boolean>;
}) {
  const [input, setInput] = useState('');
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [messages.length]);

  const submit = async () => {
    const message = input.trim();
    if (!message) {
      return;
    }
    const ok = await onSend(message);
    if (ok) {
      setInput('');
    }
  };

  return (
    <section className="panel danmu-panel">
      <div className="panel-heading">
        <div>
          <h1>弹幕</h1>
          <p>{running ? '正在监听自己的直播间' : '未连接'}</p>
        </div>
        <button className={`button ${running ? 'secondary' : 'primary'} compact`} onClick={running ? onDisconnect : onConnect}>
          {running ? <WifiOff size={16} /> : <Wifi size={16} />}
          {running ? '断开' : '连接'}
        </button>
      </div>

      <div className="message-list" ref={listRef}>
        {messages.length === 0 && <div className="empty-line">暂无弹幕</div>}
        {messages.map((message) => (
          <MessageRow key={message.id} message={message} />
        ))}
      </div>

      <div className="send-row">
        <input
          value={input}
          onChange={(event) => setInput(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              void submit();
            }
          }}
          placeholder="发送弹幕"
        />
        <button className="button primary compact" onClick={() => void submit()} disabled={!input.trim()}>
          <Send size={16} /> 发送
        </button>
      </div>
    </section>
  );
}

function MessageRow({ message }: { message: DanmuMessage }) {
  if (message.type === 'danmu') {
    return (
      <div className="message-row danmu">
        <div className="message-avatar">{message.face ? <img src={message.face} alt="" referrerPolicy="no-referrer" /> : null}</div>
        <div>
          <div className="message-name">{message.uname}</div>
          <div className="message-bubble">{message.msg}</div>
        </div>
      </div>
    );
  }
  return <div className={`message-row system ${message.type}`}>{message.msg}</div>;
}

function SettingsView({
  theme,
  notifyDanmu,
  onTheme,
  onNotify
}: {
  theme: 'system' | 'light' | 'dark';
  notifyDanmu: boolean;
  onTheme: (theme: 'system' | 'light' | 'dark') => void;
  onNotify: (enabled: boolean) => void;
}) {
  return (
    <section className="panel settings-panel">
      <div className="panel-heading">
        <div>
          <h1>设置</h1>
          <p>窗口和通知</p>
        </div>
      </div>

      <div className="setting-row">
        <div>
          <strong>外观</strong>
          <span>跟随系统或固定主题</span>
        </div>
        <div className="segmented">
          <button className={theme === 'system' ? 'active' : ''} onClick={() => onTheme('system')}>
            <Power size={15} /> 系统
          </button>
          <button className={theme === 'light' ? 'active' : ''} onClick={() => onTheme('light')}>
            <Sun size={15} /> 浅色
          </button>
          <button className={theme === 'dark' ? 'active' : ''} onClick={() => onTheme('dark')}>
            <Moon size={15} /> 深色
          </button>
        </div>
      </div>

      <div className="setting-row">
        <div>
          <strong>弹幕通知</strong>
          <span>新弹幕触发 macOS Notification</span>
        </div>
        <button className={`button compact ${notifyDanmu ? 'secondary' : 'primary'}`} onClick={() => onNotify(!notifyDanmu)}>
          {notifyDanmu ? <Bell size={16} /> : <BellOff size={16} />}
          {notifyDanmu ? '已开启' : '已关闭'}
        </button>
      </div>
    </section>
  );
}

function Modal({ children, onClose }: { children: React.ReactNode; onClose: () => void }) {
  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="modal" onMouseDown={(event) => event.stopPropagation()}>
        {children}
      </div>
    </div>
  );
}
