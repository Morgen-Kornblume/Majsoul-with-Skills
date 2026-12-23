import { useCallback, useEffect, useRef, useState } from 'react';
import type { AuthUser, GamePush, LobbyRoomSummary, RoomView, UserStats } from './types';
import {
  apiRequest,
  clearToken,
  connectSocket,
  disconnectSocket,
  emitAck,
  loadToken,
  saveToken,
  socket,
} from './socket';
import AuthScreen from './components/AuthScreen';
import Lobby from './components/Lobby';
import WaitingRoom from './components/WaitingRoom';
import GameTable from './components/GameTable';
import HistoryModal from './components/HistoryModal';
import LogsModal from './components/LogsModal';
import SkillGuide from './components/SkillGuide';

interface AuthState {
  token: string;
  user: AuthUser;
  stats?: UserStats;
}

export default function App() {
  const [auth, setAuth] = useState<AuthState | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);
  const [modal, setModal] = useState<'history' | 'logs' | null>(null);
  const [guideOpen, setGuideOpen] = useState(false);
  const [rooms, setRooms] = useState<LobbyRoomSummary[]>([]);
  const [room, setRoom] = useState<RoomView | null>(null);
  const [game, setGame] = useState<GamePush | null>(null);
  const [connected, setConnected] = useState<boolean>(false);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<number | null>(null);

  const showError = useCallback((message: string) => {
    setToast(message);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 3600);
  }, []);

  const forceLogout = useCallback((message?: string | null) => {
    clearToken();
    disconnectSocket();
    setAuth(null);
    setAuthLoading(false);
    setRooms([]);
    setRoom(null);
    setGame(null);
    setModal(null);
    setGuideOpen(false);
    setConnected(false);
    setNotice(message ?? null);
  }, []);

  // Restore session from a persisted token on first load.
  useEffect(() => {
    const token = loadToken();
    if (!token) {
      setAuthLoading(false);
      return;
    }
    let cancelled = false;
    void (async () => {
      const me = await apiRequest<{ user: AuthUser; stats: UserStats }>('/api/auth/me', { token });
      if (cancelled) return;
      if (me.ok && me.user) {
        setAuth({ token, user: me.user, stats: me.stats });
        connectSocket(token);
      } else {
        clearToken();
        setNotice('登录状态已失效，请重新登录');
      }
      setAuthLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Socket event wiring (once).
  useEffect(() => {
    const onRooms = (list: LobbyRoomSummary[]) => setRooms(list);
    const onRoom = (rv: RoomView) => {
      setRoom(rv);
      if (rv.phase === 'waiting') setGame(null);
    };
    const onGame = (g: GamePush) => {
      setGame(g);
      setRoom((prev) => {
        if (!prev || prev.id !== g.roomId) return prev;
        const phase: RoomView['phase'] = g.finalResult ? 'finished' : 'playing';
        return prev.phase === phase ? prev : { ...prev, phase };
      });
    };
    const onConnect = () => {
      setConnected(true);
      socket.emit('lobby:list', {});
    };
    const onDisconnect = () => setConnected(false);
    const onConnectError = (err: Error) => {
      const msg = err?.message ?? '';
      if (msg.startsWith('AUTH')) {
        forceLogout('登录已失效，请重新登录');
      }
    };
    const onKicked = (payload: { reason?: string }) => {
      setRoom(null);
      setGame(null);
      showError(payload?.reason ?? '已离开当前房间');
      if (socket.connected) socket.emit('lobby:list', {});
    };

    socket.on('lobby:rooms', onRooms);
    socket.on('room:state', onRoom);
    socket.on('game:state', onGame);
    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('connect_error', onConnectError);
    socket.on('room:kicked', onKicked);

    return () => {
      socket.off('lobby:rooms', onRooms);
      socket.off('room:state', onRoom);
      socket.off('game:state', onGame);
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.off('connect_error', onConnectError);
      socket.off('room:kicked', onKicked);
    };
  }, [forceLogout, showError]);

  // Refresh stats whenever we return to the lobby (depend on token, not the whole auth object).
  const authToken = auth?.token ?? null;
  useEffect(() => {
    if (!authToken || room) return;
    let cancelled = false;
    void (async () => {
      const me = await apiRequest<{ user: AuthUser; stats: UserStats }>('/api/auth/me', { token: authToken });
      if (cancelled || !me.ok || !me.user) return;
      setAuth((prev) => (prev && prev.token === authToken ? { ...prev, user: me.user, stats: me.stats } : prev));
    })();
    return () => {
      cancelled = true;
    };
  }, [authToken, room]);

  useEffect(() => {
    return () => {
      if (toastTimer.current) window.clearTimeout(toastTimer.current);
    };
  }, []);

  const handleAuthed = useCallback((token: string, user: AuthUser, stats?: UserStats) => {
    saveToken(token);
    setNotice(null);
    setAuth({ token, user, stats });
    setConnected(false);
    connectSocket(token);
  }, []);

  const handleLogout = useCallback(async () => {
    const token = auth?.token;
    if (room) await emitAck('room:leave', {});
    if (token) await apiRequest('/api/auth/logout', { method: 'POST', token });
    forceLogout('已退出登录');
  }, [auth, room, forceLogout]);

  const handleLeave = useCallback(async () => {
    await emitAck('room:leave', {});
    setRoom(null);
    setGame(null);
    if (socket.connected) socket.emit('lobby:list', {});
  }, []);

  if (authLoading) {
    return (
      <div className="app-splash">
        <div className="spinner" />
        <p>正在恢复登录状态…</p>
      </div>
    );
  }

  if (!auth) {
    return (
      <>
        <AuthScreen
          onAuthed={handleAuthed}
          notice={notice}
          onOpenSkillGuide={() => setGuideOpen(true)}
        />
        {guideOpen && <SkillGuide onClose={() => setGuideOpen(false)} />}
      </>
    );
  }

  let content;
  if (room && room.phase !== 'waiting') {
    if (game && game.roomId === room.id) {
      content = (
        <GameTable
          game={game}
          room={room}
          connected={connected}
          onError={showError}
          onLeave={() => void handleLeave()}
          onOpenSkillGuide={() => setGuideOpen(true)}
        />
      );
    } else {
      content = (
        <div className="recover-screen">
          <div className="spinner" />
          <h2>正在恢复对局…</h2>
          <p>{connected ? '正在同步牌桌状态，请稍候。' : '与服务器的连接已断开，正在尝试重新连接。'}</p>
          <button type="button" className="ghost-btn" onClick={() => void handleLeave()}>
            返回大厅
          </button>
        </div>
      );
    }
  } else if (room) {
    content = (
      <WaitingRoom
        room={room}
        connected={connected}
        onError={showError}
        onLeave={() => void handleLeave()}
        onOpenSkillGuide={() => setGuideOpen(true)}
      />
    );
  } else {
    content = (
      <Lobby
        user={auth.user}
        stats={auth.stats}
        rooms={rooms}
        connected={connected}
        onError={showError}
        onOpenHistory={() => setModal('history')}
        onOpenLogs={() => setModal('logs')}
        onOpenSkillGuide={() => setGuideOpen(true)}
        onLogout={() => void handleLogout()}
      />
    );
  }

  return (
    <>
      {content}
      {guideOpen && <SkillGuide onClose={() => setGuideOpen(false)} />}
      {modal === 'history' && (
        <HistoryModal token={auth.token} user={auth.user} onClose={() => setModal(null)} onError={showError} />
      )}
      {modal === 'logs' && (
        <LogsModal token={auth.token} user={auth.user} onClose={() => setModal(null)} onError={showError} />
      )}
      {toast && (
        <div className="toast" role="alert">
          <span className="toast-mark">!</span>
          <span>{toast}</span>
          <button type="button" onClick={() => setToast(null)} aria-label="关闭提示">
            ×
          </button>
        </div>
      )}
    </>
  );
}
