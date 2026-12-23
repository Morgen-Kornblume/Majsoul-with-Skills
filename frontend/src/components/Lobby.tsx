import { useState, type CSSProperties, type FormEvent } from 'react';
import type { AuthUser, LobbyRoomSummary, MatchLength, PlayerCount, UserStats } from '../types';
import { emitAck } from '../socket';
import { modeName, modeShort } from '../lib/tiles';
import Tile from './Tile';

interface LobbyProps {
  user: AuthUser;
  stats?: UserStats;
  rooms: LobbyRoomSummary[];
  connected: boolean;
  onError: (message: string) => void;
  onOpenHistory: () => void;
  onOpenLogs: () => void;
  onOpenSkillGuide: () => void;
  onLogout: () => void;
}

const DECOR_TILES = ['1m', '9m', '1p', '9p', '1s', '9s', 'E', 'S', 'W', 'N', 'P', 'F', 'C'];

interface PendingPassword {
  mode: 'join' | 'spectate';
  roomId: string;
}

export default function Lobby({ user, stats, rooms, connected, onError, onOpenHistory, onOpenLogs, onOpenSkillGuide, onLogout }: LobbyProps) {
  const [playerCount, setPlayerCount] = useState<PlayerCount>(4);
  const [length, setLength] = useState<MatchLength>('east');
  const [password, setPassword] = useState('');
  const [allowSpectators, setAllowSpectators] = useState(true);
  const [skillMode, setSkillMode] = useState(false);
  const [showSkillsAtStart, setShowSkillsAtStart] = useState(true);
  const [thinkBase, setThinkBase] = useState('10');
  const [thinkExtra, setThinkExtra] = useState('30');
  const [joinCode, setJoinCode] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [pending, setPending] = useState<PendingPassword | null>(null);
  const [pwInput, setPwInput] = useState('');
  const [pwError, setPwError] = useState<string | null>(null);

  const validatePassword = (): string | null => {
    if (!password) return null;
    if (password.length < 4 || password.length > 32) {
      onError('房间密码需为 4–32 位（留空表示不设密码）');
      return null;
    }
    return password;
  };

  const createRoom = async (quick: boolean) => {
    if (busy) return;
    if (password && (password.length < 4 || password.length > 32)) {
      onError('房间密码需为 4–32 位（留空表示不设密码）');
      return;
    }
    const baseNum = Number(thinkBase);
    const extraNum = Number(thinkExtra);
    if (!Number.isInteger(baseNum) || baseNum < 1 || baseNum > 120) {
      onError('每回合基础思考时间需为 1–120 秒的整数');
      return;
    }
    if (!Number.isInteger(extraNum) || extraNum < 0 || extraNum > 300) {
      onError('每人全局额外思考时间需为 0–300 秒的整数');
      return;
    }
    const pw = validatePassword();
    if (password && pw === null) return;
    setBusy(quick ? 'quick' : 'create');
    const res = await emitAck(quick ? 'room:quickStart' : 'room:create', {
      playerCount,
      length,
      password: password || undefined,
      allowSpectators,
      skillMode,
      showSkillsAtStart: skillMode ? showSkillsAtStart : undefined,
      thinkBaseSeconds: baseNum,
      thinkExtraSeconds: extraNum,
    });
    setBusy(null);
    if (!res.ok) onError(res.error ?? (quick ? '快速开始失败' : '创建房间失败'));
  };

  const quickJoin = async () => {
    if (busy) return;
    setBusy('quickjoin');
    const res = await emitAck('room:quickJoin', {});
    setBusy(null);
    if (!res.ok) onError(res.error ?? '一键加入失败');
  };

  const joinByCodeAttempt = async (code: string, pw?: string) => {
    setBusy(pw !== undefined ? 'pw' : `join-${code}`);
    const res = await emitAck('room:join', { roomId: code, password: pw || undefined });
    setBusy(null);
    return res;
  };

  const spectateAttempt = async (roomId: string, pw?: string) => {
    setBusy(pw !== undefined ? 'pw' : `watch-${roomId}`);
    const res = await emitAck('room:spectate', { roomId, password: pw || undefined });
    setBusy(null);
    return res;
  };

  const submitJoinCode = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const code = joinCode.trim().toUpperCase();
    if (!code) {
      onError('请输入房间号');
      return;
    }
    const res = await joinByCodeAttempt(code);
    if (res.ok) {
      setJoinCode('');
      return;
    }
    if ((res.error ?? '').includes('密码')) {
      setPending({ mode: 'join', roomId: code });
      setPwInput('');
      setPwError(null);
      return;
    }
    onError(res.error ?? '加入房间失败');
  };

  const requestJoin = async (room: LobbyRoomSummary) => {
    if (busy) return;
    if (room.hasPassword) {
      setPending({ mode: 'join', roomId: room.id });
      setPwInput('');
      setPwError(null);
      return;
    }
    const res = await joinByCodeAttempt(room.id);
    if (!res.ok) onError(res.error ?? '加入房间失败');
  };

  const requestSpectate = async (room: LobbyRoomSummary) => {
    if (busy) return;
    if (room.hasPassword) {
      setPending({ mode: 'spectate', roomId: room.id });
      setPwInput('');
      setPwError(null);
      return;
    }
    const res = await spectateAttempt(room.id);
    if (!res.ok) onError(res.error ?? '进入观战失败');
  };

  const submitPasswordPrompt = async (e: FormEvent) => {
    e.preventDefault();
    if (!pending || busy) return;
    if (!pwInput) {
      setPwError('请输入房间密码');
      return;
    }
    const res = pending.mode === 'join' ? await joinByCodeAttempt(pending.roomId, pwInput) : await spectateAttempt(pending.roomId, pwInput);
    if (res.ok) {
      setPending(null);
      setPwInput('');
      setPwError(null);
      setJoinCode('');
    } else {
      setPwError(res.error ?? '密码错误');
    }
  };

  const refresh = async () => {
    await emitAck('lobby:list', {});
  };

  const isSanma = playerCount === 3;
  const statsLine = stats
    ? `已对局 ${stats.matches} 场 · 一位 ${stats.wins} 次 · 平均顺位 ${stats.avgRank != null ? stats.avgRank.toFixed(2) : '—'}${stats.bestScore != null ? ` · 最佳精算 ${stats.bestScore > 0 ? '+' : ''}${stats.bestScore.toFixed(1)}` : ''}`
    : null;

  return (
    <div className="lobby-shell">
      <div className="bg-layer bg-seigaiha" aria-hidden="true" />
      <div className="bg-glow bg-glow-a" aria-hidden="true" />
      <div className="bg-glow bg-glow-b" aria-hidden="true" />
      <div className="petals" aria-hidden="true">
        {Array.from({ length: 10 }).map((_, i) => (
          <span key={i} className={`petal petal-${i + 1}`} />
        ))}
      </div>

      <header className="lobby-topbar">
        <div className="brand">
          <div className="brand-mark">雀</div>
          <div className="brand-text">
            <div className="brand-title">雀魂演武场</div>
            <div className="brand-sub">MAHJONG SOUL · RANKED RULESET</div>
          </div>
        </div>
        <div className="topbar-right">
          <span className={`conn-pill ${connected ? 'online' : 'offline'}`}>
            <span className="conn-dot" />
            {connected ? '服务器已连接' : '正在连接服务器…'}
          </span>
          <div className="account-chip">
            <span className="account-avatar">{user.nickname.slice(0, 1) || '雀'}</span>
            <div className="account-text">
              <strong>
                {user.nickname}
                {user.isGuest && <span className="badge slate">游客</span>}
                {user.role === 'admin' && <span className="badge gold">管理员</span>}
              </strong>
              <small>@{user.username}</small>
            </div>
          </div>
          <button type="button" className="ghost-btn small" onClick={onOpenHistory}>
            我的牌谱
          </button>
          <button type="button" className="ghost-btn small" onClick={onOpenLogs}>
            {user.role === 'admin' ? '行为日志 · 全部' : '行为日志'}
          </button>
          <button type="button" className="ghost-btn small" onClick={onOpenSkillGuide}>
            技能说明
          </button>
          <button type="button" className="ghost-btn small" onClick={() => setRulesOpen(true)}>
            规则说明
          </button>
          <button type="button" className="ghost-btn small danger" onClick={onLogout}>
            退出登录
          </button>
        </div>
      </header>

      <main className="lobby-main">
        <section className="hero">
          <div className="hero-copy">
            <div className="eyebrow">
              <span className="eyebrow-line" />
              段位场规则复刻 · 纯网页对局
            </div>
            <h1>
              立直、鸣牌、和了。
              <br />
              <span className="gold-text">在浏览器里开一桌段位场。</span>
            </h1>
            <p className="hero-desc">
              四人东风 / 半庄、三人东风 / 半庄均已支持。赤宝牌、里宝牌、拔北、流局满贯、立直振听、一发、岭上、抢杠与完整点数结算；
              无需安装任何应用，打开网页即可与好友开桌、实时观战，并自动保存每场牌谱与行为日志。
            </p>
            <div className="hero-chips">
              <span>四人 25000 原点</span>
              <span>三人 35000 原点 · 拔北</span>
              <span>流局满贯</span>
              <span>牌谱 / 行为日志入库</span>
              <span>实时观战</span>
            </div>
            {statsLine && (
              <div className="my-stats-line">
                <span className="my-stats-label">我的战绩</span>
                {statsLine}
              </div>
            )}
          </div>
          <div className="hero-art" aria-hidden="true">
            <div className="hero-table-disc">
              <div className="hero-disc-ring" />
              <div className="hero-disc-center">
                <span>東</span>
                <small>一局</small>
              </div>
            </div>
            <div className="hero-tiles">
              {DECOR_TILES.map((t, i) => (
                <Tile key={t} tile={t} size="lg" className="hero-tile" style={{ '--i': i } as CSSProperties} />
              ))}
            </div>
            <div className="hero-caption">国士无双十三面 · 役满</div>
          </div>
        </section>

        <section className="lobby-grid">
          <div className="panel create-panel">
            <div className="panel-head">
              <div>
                <div className="panel-kicker">CREATE ROOM</div>
                <h2>创建房间</h2>
              </div>
              <div className="panel-seal">段位场</div>
            </div>

            <div className="field">
              <span className="field-label">对局人数</span>
              <div className="segmented" role="group" aria-label="对局人数">
                <button
                  type="button"
                  className={playerCount === 4 ? 'active' : ''}
                  onClick={() => setPlayerCount(4)}
                  disabled={busy !== null}
                >
                  <strong>四人麻将</strong>
                  <small>标准 136 枚 · 可吃碰杠</small>
                </button>
                <button
                  type="button"
                  className={playerCount === 3 ? 'active' : ''}
                  onClick={() => setPlayerCount(3)}
                  disabled={busy !== null}
                >
                  <strong>三人麻将</strong>
                  <small>108 枚 · 拔北 · 无吃</small>
                </button>
              </div>
            </div>

            <div className="field">
              <span className="field-label">场次</span>
              <div className="segmented compact" role="group" aria-label="场次">
                <button
                  type="button"
                  className={length === 'east' ? 'active' : ''}
                  onClick={() => setLength('east')}
                  disabled={busy !== null}
                >
                  <strong>东风战</strong>
                  <small>东 1 局 – 东 4 局</small>
                </button>
                <button
                  type="button"
                  className={length === 'south' ? 'active' : ''}
                  onClick={() => setLength('south')}
                  disabled={busy !== null}
                >
                  <strong>半庄战</strong>
                  <small>东场 + 南场</small>
                </button>
              </div>
            </div>

            <div className="create-options">
              <label className="field">
                <span className="field-label">房间密码（可选，4–32 位）</span>
                <input
                  className="text-input"
                  type="password"
                  value={password}
                  maxLength={32}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="留空表示无密码；带密码的房间不会进入一键加入"
                  disabled={busy !== null}
                  autoComplete="off"
                />
              </label>
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={allowSpectators}
                  onChange={(e) => setAllowSpectators(e.target.checked)}
                  disabled={busy !== null}
                />
                <span className="check-box" aria-hidden="true" />
                <span>
                  <strong>允许观战</strong>
                  <small>允许其他登录玩家实时观看本房间对局（带密码房间需输入密码）</small>
                </span>
              </label>
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={skillMode}
                  onChange={(e) => setSkillMode(e.target.checked)}
                  disabled={busy !== null}
                />
                <span className="check-box" aria-hidden="true" />
                <span>
                  <strong>技能模式</strong>
                  <small>开局时每名玩家随机抽取 1 个技能，不同玩家不会重复；电脑会优先发动技能</small>
                </span>
              </label>
              <label className="check-row" style={{ opacity: skillMode ? 1 : 0.5 }}>
                <input
                  type="checkbox"
                  checked={showSkillsAtStart}
                  onChange={(e) => setShowSkillsAtStart(e.target.checked)}
                  disabled={busy !== null || !skillMode}
                />
                <span className="check-box" aria-hidden="true" />
                <span>
                  <strong>开局显示技能</strong>
                  <small>关闭后开局不显示技能，发动技能时在牌桌中央播放技能名动画并在对应玩家旁显示</small>
                </span>
              </label>
            </div>

            <div className="think-options">
              <div className="think-options-head">
                <strong>多人房间思考时间</strong>
                <small>仅在房间内有至少 2 名人类玩家时生效；默认 10s + 30s。基础时间每回合重置，额外时间由该玩家整场共享。</small>
              </div>
              <div className="think-inputs">
                <label>
                  <span>每回合基础</span>
                  <div className="think-input-wrap">
                    <input
                      type="number"
                      min={1}
                      max={120}
                      step={1}
                      value={thinkBase}
                      onChange={(e) => setThinkBase(e.target.value)}
                      disabled={busy !== null}
                    />
                    <i>秒</i>
                  </div>
                </label>
                <span className="think-plus">+</span>
                <label>
                  <span>每人全局额外</span>
                  <div className="think-input-wrap">
                    <input
                      type="number"
                      min={0}
                      max={300}
                      step={1}
                      value={thinkExtra}
                      onChange={(e) => setThinkExtra(e.target.value)}
                      disabled={busy !== null}
                    />
                    <i>秒</i>
                  </div>
                </label>
                <div className="think-preview">
                  当前：<b>{thinkBase || '?'}s + {thinkExtra || '?'}s</b>
                </div>
              </div>
            </div>

            <div className="rule-box">
              <div className="rule-box-head">
                <span>{modeName({ playerCount, length })}</span>
                <span className="rule-tag">
                  {skillMode ? `技能模式 · 随机不重复${showSkillsAtStart ? '' : ' · 隐藏开局'}` : isSanma ? '自摸损 · 拔北' : '赤五 × 3'}
                </span>
              </div>
              <div className="rule-grid">
                <div>
                  <small>起始点数</small>
                  <b>{isSanma ? '35,000' : '25,000'}</b>
                </div>
                <div>
                  <small>返点</small>
                  <b>{isSanma ? '40,000' : '30,000'}</b>
                </div>
                <div>
                  <small>顺位马</small>
                  <b>{isSanma ? '+15 / 0 / -15' : '+15 / +5 / -5 / -15'}</b>
                </div>
                <div>
                  <small>不听罚符 / 本场</small>
                  <b>{isSanma ? '2000 / 200' : '3000 / 300'}</b>
                </div>
              </div>
              <p className="rule-note">
                {isSanma
                  ? '不使用 2万–8万；宝牌指示牌 1万 ↔ 9万；北风可拔北；流局满贯按满贯自摸结算并替代不听罚符。'
                  : '红 5万 / 5筒 / 5索各 1 枚；有食断、有后付、无食替；支持流局满贯与途中流局连庄。'}
              </p>
            </div>

            <div className="create-actions">
              <button
                type="button"
                className="primary-btn big"
                onClick={() => void createRoom(false)}
                disabled={busy !== null || !connected}
              >
                {busy === 'create' ? '创建中…' : '创建房间'}
                <span className="btn-arrow">→</span>
              </button>
              <button
                type="button"
                className="secondary-btn big"
                onClick={() => void createRoom(true)}
                disabled={busy !== null || !connected}
              >
                {busy === 'quick' ? '正在入座…' : '快速开始（电脑补齐）'}
              </button>
            </div>
            <p className="create-hint">创建房间后，把 6 位房间号与密码（如设置了）发给好友即可加入；空位可由电脑补齐。</p>
          </div>

          <div className="panel rooms-panel">
            <div className="panel-head">
              <div>
                <div className="panel-kicker">OPEN TABLES</div>
                <h2>大厅房间</h2>
              </div>
              <button type="button" className="ghost-btn small" onClick={() => void refresh()}>
                刷新列表
              </button>
            </div>

            <button
              type="button"
              className="quickjoin-btn"
              onClick={() => void quickJoin()}
              disabled={busy !== null || !connected}
            >
              <span className="quickjoin-icon">加</span>
              <span className="quickjoin-text">
                <strong>{busy === 'quickjoin' ? '正在寻找等待中的房间…' : '一键加入等待中房间'}</strong>
                <small>自动加入无密码且有空位的等待房间；带密码或已满的房间会被跳过</small>
              </span>
              <span className="quickjoin-arrow">→</span>
            </button>

            <form className="join-code-form" onSubmit={submitJoinCode}>
              <input
                className="text-input code-input"
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6))}
                placeholder="输入 6 位房间号直接加入"
                maxLength={6}
                disabled={busy !== null}
                aria-label="房间号"
              />
              <button type="submit" className="secondary-btn" disabled={busy !== null || !connected || joinCode.length === 0}>
                {busy === `join-${joinCode}` ? '加入中…' : '加入'}
              </button>
            </form>

            <div className="room-list">
              {rooms.length === 0 ? (
                <div className="empty-rooms">
                  <div className="empty-mark">空</div>
                  <strong>暂时没有可加入或可观的房间</strong>
                  <p>在左侧创建一个房间，或点击“快速开始”与电脑立即对局。</p>
                </div>
              ) : (
                rooms.map((room) => (
                  <div className={`room-row phase-${room.phase}`} key={room.id}>
                    <div className="room-mode-badge" data-sanma={room.rules.playerCount === 3}>
                      <span>{room.rules.playerCount === 4 ? '四麻' : '三麻'}</span>
                      <small>{room.rules.length === 'east' ? '东风' : '半庄'}</small>
                    </div>
                    <div className="room-info">
                      <div className="room-title-line">
                        <span className="room-code">{room.id}</span>
                        <span className={`room-phase-pill ${room.phase}`}>{room.phase === 'waiting' ? '等待中' : '对局中'}</span>
                        {room.hasPassword && <span className="room-lock-pill">带密码</span>}
                        {room.allowSpectators && (
                          <span className="room-watch-pill">可观战{room.spectatorCount > 0 ? ` · ${room.spectatorCount} 人` : ''}</span>
                        )}
                        <span className="room-time-pill" title="多人房间思考时间（每回合基础 + 每人全局额外）">
                          {room.thinkBaseSeconds}s+{room.thinkExtraSeconds}s
                        </span>
                      </div>
                      <div className="room-meta">
                        房主 {room.hostName} · 玩家 {room.humans} / {room.total} · {modeShort(room.rules)}
                        {room.phase === 'waiting' && room.emptySeats > 0 ? ` · 空位 ${room.emptySeats}` : ''}
                      </div>
                    </div>
                    <div className="room-row-actions">
                      {room.phase === 'waiting' && room.joinable && (
                        <button
                          type="button"
                          className="join-btn"
                          onClick={() => void requestJoin(room)}
                          disabled={busy !== null || !connected}
                        >
                          {room.hasPassword ? '输入密码加入' : busy === `join-${room.id}` ? '加入中…' : '加入房间'}
                        </button>
                      )}
                      {room.allowSpectators && (
                        <button
                          type="button"
                          className="watch-btn"
                          onClick={() => void requestSpectate(room)}
                          disabled={busy !== null || !connected}
                        >
                          {busy === `watch-${room.id}` ? '进入中…' : '观战'}
                        </button>
                      )}
                      {!room.joinable && !room.allowSpectators && (
                        <span className="room-full-label">{room.phase === 'waiting' ? '已满' : '不可观战'}</span>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="room-panel-footer">
              <div>
                <span className="live-dot" />
                房间列表实时更新
              </div>
              <div>等待中 / 可观战的对局均会显示</div>
            </div>
          </div>
        </section>
      </main>

      <footer className="lobby-footer">
        <span>雀魂演武场 v0.2 · 账号 / 牌谱 / 行为日志 / 观战 / 流局满贯</span>
        <span>纯网页运行，无需安装 · Docker 一键部署 · 仅供学习与技术演示</span>
      </footer>

      {rulesOpen && (
        <div className="modal-backdrop" onClick={() => setRulesOpen(false)}>
          <div className="rules-modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <div>
                <div className="panel-kicker">RULESET</div>
                <h2>段位场规则基线</h2>
              </div>
              <button type="button" className="icon-close" onClick={() => setRulesOpen(false)} aria-label="关闭">
                ×
              </button>
            </div>
            <div className="rules-columns">
              <div>
                <h3>四人段位场</h3>
                <ul>
                  <li>起始 25,000 点，返点 30,000 点；一位必要点数 30,000。</li>
                  <li>顺位马：一位 +15、二位 +5、三位 -5、四位 -15。</li>
                  <li>红 5万 / 5筒 / 5索各 1 枚；有食断、有后付、无食替。</li>
                  <li>不听罚符 3,000 点；本场 300 点（自摸每家 100）。</li>
                  <li>听牌流局庄家连庄、不听下庄；途中流局连庄。</li>
                  <li>击飞：点数小于 0 立即结束；0 点继续。</li>
                  <li>东四 / 南四一位庄家且达到返点 → 和了止。</li>
                  <li>无玩家达到返点 → 南入 / 西入；加时中有人达到返点即结束；最长至南四 / 西四强制结算。</li>
                </ul>
              </div>
              <div>
                <h3>三人段位场</h3>
                <ul>
                  <li>起始 35,000 点，返点 40,000 点；顺位马 +15 / 0 / -15。</li>
                  <li>去除 2万–8万，共 108 枚；无三色同顺、三色同刻；不可吃。</li>
                  <li>红 5筒 / 5索各 1 枚；宝牌指示牌 1万 ↔ 9万。</li>
                  <li>北风为拔北宝牌：拔北计 1 番并摸岭上牌，不翻杠宝牌；可被抢北（需有役，不计抢杠）。</li>
                  <li>自摸损：按四人麻将支付表，缺少的北家支付不补。</li>
                  <li>本场 200 点；不听罚符 2,000 点；岭上牌 8 枚。</li>
                </ul>
              </div>
            </div>
            <div className="rules-columns" style={{ marginTop: 14 }}>
              <div>
                <h3>流局满贯（雀魂规则）</h3>
                <ul>
                  <li>荒牌流局时，自己的牌河全部为幺九牌（含字牌）且没有任何一张被他人吃 / 碰 / 杠，即达成流局满贯；自己可以鸣牌。</li>
                  <li>以满贯自摸结算并替代不听罚符；本局不收本场费与立直棒，下一局本场 +1。</li>
                  <li>本局按流局处理：庄家是否连庄只看庄家手牌是否听牌。</li>
                  <li>多名玩家同时达成时，各按满贯自摸分别结算；三人场采用自摸损支付。</li>
                </ul>
              </div>
              <div>
                <h3>账号、牌谱与观战</h3>
                <ul>
                  <li>登录账号后，对局结束自动把终局结果、每局结算与完整行动日志保存到数据库。</li>
                  <li>「我的牌谱」可查看自己参与的对局；管理员可查看全部牌谱与全部行为日志。</li>
                  <li>房间可设置 4–32 位密码并选择是否允许观战；带密码房间需输入密码加入或观战。</li>
                  <li>观战者只接收公开信息且不能操作牌局；房主关闭观战会立即移除观战者。</li>
                  <li>「一键加入等待中房间」自动匹配无密码且有空位的等待房间。</li>
                </ul>
              </div>
            </div>
            <div className="rules-footnote">
              役种：立直、两立直、一发、平和、断幺九、一杯口 / 二杯口、役牌、混全 / 纯全、一气、三色、混一色 / 清一色、
              七对子、对对和、三暗刻、三杠子、小三元、混老头及主要役满（国士十三面、四暗刻单骑、大三元、大 / 小四喜、
              字一色、清老头、绿一色、九莲宝灯、四杠子、天和 / 地和），支持双倍 / 多倍役满叠加与累计役满。
            </div>
          </div>
        </div>
      )}

      {pending && (
        <div className="modal-backdrop" onClick={() => setPending(null)}>
          <form className="password-prompt" onClick={(e) => e.stopPropagation()} onSubmit={submitPasswordPrompt}>
            <div className="panel-kicker">ROOM PASSWORD</div>
            <h3>{pending.mode === 'join' ? '输入密码加入房间' : '输入密码进入观战'}</h3>
            <p>
              房间 <b>{pending.roomId}</b> 设置了密码，请输入房主提供的密码。
            </p>
            <input
              className="text-input"
              type="password"
              value={pwInput}
              onChange={(e) => setPwInput(e.target.value)}
              placeholder="房间密码"
              maxLength={32}
              autoFocus
              disabled={busy !== null}
            />
            {pwError && <div className="auth-error">{pwError}</div>}
            <div className="password-actions">
              <button type="button" className="ghost-btn" onClick={() => setPending(null)} disabled={busy !== null}>
                取消
              </button>
              <button type="submit" className="primary-btn" disabled={busy !== null}>
                {busy === 'pw' ? '验证中…' : pending.mode === 'join' ? '加入房间' : '进入观战'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
