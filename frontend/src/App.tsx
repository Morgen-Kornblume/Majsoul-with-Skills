import { useCallback, useEffect, useRef, useState } from 'react';
import type { GamePush, LobbyRoomSummary, RoomView } from './types';
import { emitAck, loadPlayerName, savePlayerName, socket } from './socket';
import Lobby from './components/Lobby';
import WaitingRoom from './components/WaitingRoom';
import GameTable from './components/GameTable';

function defaultName(): string {
  const saved = loadPlayerName();
  if (saved) return saved;
  return `雀士${Math.floor(1000 + Math.random() * 9000)}`;
}

export default function App() {
  const [name, setName] = useState<string>(defaultName);
  const [rooms, setRooms] = useState<LobbyRoomSummary[]>([]);
  const [room, setRoom] = useState<RoomView | null>(null);
  const [game, setGame] = useState<GamePush | null>(null);
  const [connected, setConnected] = useState<boolean>(socket.connected);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<number | null>(null);

  const showError = useCallback((message: string) => {
    setToast(message);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 3600);
  }, []);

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

    socket.on('lobby:rooms', onRooms);
    socket.on('room:state', onRoom);
    socket.on('game:state', onGame);
    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);

    if (socket.connected) {
      setConnected(true);
      socket.emit('lobby:list', {});
    }

    return () => {
      socket.off('lobby:rooms', onRooms);
      socket.off('room:state', onRoom);
      socket.off('game:state', onGame);
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
    };
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimer.current) window.clearTimeout(toastTimer.current);
    };
  }, []);

  const handleNameChange = useCallback((next: string) => {
    setName(next);
    savePlayerName(next);
  }, []);

  const handleLeave = useCallback(async () => {
    await emitAck('room:leave', {});
    setRoom(null);
    setGame(null);
    socket.emit('lobby:list', {});
  }, []);

  let content;
  if (room && room.phase !== 'waiting') {
    if (game && game.roomId === room.id) {
      content = <GameTable game={game} room={room} connected={connected} onError={showError} onLeave={() => void handleLeave()} />;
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
    content = <WaitingRoom room={room} connected={connected} onError={showError} onLeave={() => void handleLeave()} />;
  } else {
    content = <Lobby name={name} onNameChange={handleNameChange} rooms={rooms} connected={connected} onError={showError} />;
  }

  return (
    <>
      {content}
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
