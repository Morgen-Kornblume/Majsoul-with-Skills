import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties, RefObject } from 'react';
import type {
  CallOption,
  ClientMeldView,
  ClientPlayerView,
  GameAction,
  GamePush,
  RoundView,
  RoomView,
  ScoreResult,
  SkillActivationView,
  WinCandidate,
} from '../types';
import { SKILL_NAMES } from '../types';
import { emitAck } from '../socket';
import { formatPoints, kindLabel, kindLabels, kindOf, modeName, windName } from '../lib/tiles';
import Tile from './Tile';
import ResultModal from './ResultModal';

interface GameTableProps {
  game: GamePush;
  room: RoomView;
  connected: boolean;
  onError: (message: string) => void;
  onLeave: () => void;
  onOpenSkillGuide: () => void;
}

type TablePos = 'bottom' | 'right' | 'top' | 'left';

function positionOf(seat: number, mySeat: number, playerCount: number): TablePos {
  const rel = (seat - mySeat + playerCount) % playerCount;
  if (rel === 0) return 'bottom';
  if (playerCount === 4) {
    if (rel === 1) return 'right';
    if (rel === 2) return 'top';
    return 'left';
  }
  return rel === 1 ? 'right' : 'left';
}

function useStageScale(ref: RefObject<HTMLDivElement | null>): number {
  const [scale, setScale] = useState(1);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (w > 0 && h > 0) setScale(Math.min(w / 1280, h / 800));
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    window.addEventListener('resize', update);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', update);
    };
  }, [ref]);
  return scale;
}

function scoreShort(score: ScoreResult): string {
  if (score.yakuman.length > 0) return score.limitLabel || '役满';
  const base = `${score.han}番${score.fu}符`;
  return score.limitLabel ? `${score.limitLabel} · ${base}` : base;
}

function isFuriten(p: ClientPlayerView): boolean {
  return p.tempFuriten || p.riichiFuriten;
}

function PlayerTag({
  player,
  game,
  variant,
  active,
  hideYouBadge = false,
}: {
  player: ClientPlayerView;
  game: GamePush;
  variant: 'me' | 'compact';
  active: boolean;
  hideYouBadge?: boolean;
}) {
  const riichiLabel = player.doubleRiichi ? '两立直' : '立直';
  const waits = player.seat === game.mySeat ? (game.myWaits.length > 0 ? game.myWaits : player.waits ?? []) : [];
  const showWaits = waits.length > 0 && !game.finalResult;
  const tc = game.timeControl;
  const showExtraTime = Boolean(tc?.enabled && !player.isBot);
  const extraSec = showExtraTime ? Math.max(0, Math.ceil((tc.extraRemaining[player.seat] ?? 0) / 1000)) : 0;
  return (
    <div className={`player-tag ${variant === 'me' ? 'me' : 'compact'} wind-${player.wind} ${active ? 'active' : ''} ${player.connected ? '' : 'offline'}`}>
      <span className={`wind-badge wind-${player.wind} ${player.dealer ? 'dealer' : ''}`}>
        {windName(player.wind)}
        {player.dealer && <i>亲</i>}
      </span>
      <div className="tag-main">
        <div className="tag-name-line">
          <span className="tag-name" title={player.name}>{player.name}</span>
          {variant === 'me' && !hideYouBadge && <span className="badge teal">你</span>}
          {player.riichi && <span className="mini-tag riichi">{riichiLabel}</span>}
          {player.ippatsu && <span className="mini-tag ippatsu">一发</span>}
          {isFuriten(player) && <span className="mini-tag furiten">振听</span>}
          {player.skill && player.skillRevealed !== false && (
            <span className={`mini-tag skill-tag ${player.skill === 'peek' || player.skill === 'throne' ? 'gold' : ''}`}>
              {SKILL_NAMES[player.skill] ?? player.skill}
            </span>
          )}
          {player.skill === 'chain' && player.skillRevealed !== false && player.chainKind != null && (
            <span className="mini-tag chain-tag">铁索 {kindLabel(player.chainKind)}</span>
          )}
          {!player.connected && !player.isBot && <span className="mini-tag offline">离线</span>}
        </div>
        <div className="tag-points">
          {formatPoints(player.points)}
          <small>点</small>
        </div>
        {showExtraTime && (
          <div className={`tag-extra ${extraSec <= 0 ? 'empty' : ''} ${extraSec <= 5 ? 'low' : ''}`} title="整场共享的剩余额外思考时间">
            额外 <b>{extraSec}s</b>
          </div>
        )}
        {variant === 'me' && showWaits && (
          <div className="tag-waits">
            听牌 <b>{kindLabels(waits)}</b>
            {isFuriten(player) && <span>（振听中）</span>}
          </div>
        )}
      </div>
    </div>
  );
}

function River({ player, pos }: { player: ClientPlayerView; pos: TablePos }) {
  return (
    <div className={`river river-${pos}`} aria-label={`${player.name} 的牌河`}>
      {player.discards.map((d, i) => (
        <div
          key={`${d.tile}-${i}`}
          className={`river-cell ${d.riichi ? 'riichi-decl' : ''} ${d.called ? 'called' : ''} ${d.skillBlocked ? 'skill-blocked' : ''}`}
          title={`${d.tile}${d.riichi ? ' · 立直宣言牌' : ''}${d.called ? ' · 已被鸣牌' : ''}${d.skillBlocked ? ' · 守望莱茵：不可被吃碰明杠' : ''}`}
        >
          <Tile tile={d.tile} size="sm" rotated={d.riichi} dimmed={d.called} className={d.riichi ? 'riichi-tile' : ''} />
          {d.called && <span className="called-mark">鸣</span>}
          {d.skillBlocked && <span className="skill-mark">守</span>}
        </div>
      ))}
    </div>
  );
}

function MeldView({ meld }: { meld: ClientMeldView }) {
  const label = meld.type === 'ankan' ? '暗杠' : meld.type === 'kakan' ? '加杠' : meld.type === 'minkan' ? '明杠' : meld.type === 'pon' ? '碰' : '吃';
  return (
    <div className={`melds-group meld-${meld.type}`} title={`${label} ${meld.tiles.join(' ')}`}>
      {meld.tiles.map((t, i) => {
        const innerAnkan = meld.type === 'ankan' && (i === 1 || i === 2);
        const called = meld.type !== 'ankan' && t === meld.calledTile;
        return <Tile key={`${t}-${i}`} tile={t} size="sm" faceDown={innerAnkan} className={called ? 'called' : ''} />;
      })}
      <span className="meld-tag">{label}{meld.actualTiles ? ' · 揭示' : ''}</span>
    </div>
  );
}

function MeldsZone({ player, pos }: { player: ClientPlayerView; pos: TablePos }) {
  const hasAny = player.melds.length > 0 || player.kita.length > 0;
  return (
    <div className={`melds-zone zone-${pos} ${hasAny ? '' : 'empty'}`}>
      {player.kita.length > 0 && (
        <div className="melds-group meld-kita" title={`拔北 ${player.kita.length} 枚`}>
          {player.kita.map((_, i) => (
            <Tile key={i} tile="N" size="sm" />
          ))}
          <span className="meld-tag">拔北 ×{player.kita.length}</span>
        </div>
      )}
      {player.melds.map((m, i) => (
        <MeldView key={`${m.type}-${i}`} meld={m} />
      ))}
    </div>
  );
}

function OpponentHand({ player, pos }: { player: ClientPlayerView; pos: TablePos }) {
  const count = Math.max(0, player.concealedCount);
  return (
    <div className={`hand-backs hand-backs-${pos}`} aria-label={`${player.name} 的手牌（${count} 张）`}>
      {Array.from({ length: count }).map((_, i) => (
        <Tile key={i} tile="E" size="sm" faceDown />
      ))}
    </div>
  );
}

function CenterConsole({ game, r }: { game: GamePush; r: RoundView }) {
  const active = r.players[r.turn];
  const statusLabel = r.context === 'ended' ? '本局结束' : r.context === 'prompt' ? '技能选择' : r.pending ? '等待回应' : r.turn === game.mySeat ? '你的回合' : `${active?.name ?? ''} 回合`;
  const fullWall = game.rules.playerCount === 4 ? 69 : 54;
  const wallSegments = 18;
  const onSegments = Math.max(0, Math.min(wallSegments, Math.ceil((r.remainingLive / fullWall) * wallSegments)));
  const posMap = new Map<TablePos, ClientPlayerView>();
  for (const p of r.players) posMap.set(positionOf(p.seat, game.mySeat, game.rules.playerCount), p);

  return (
    <div className={`center-console ${r.pending ? 'is-waiting' : ''} ${r.turn === game.mySeat && r.context === 'discard' ? 'my-turn' : ''}`}>
      <div className="console-compass" aria-hidden="true">
        {(['top', 'right', 'bottom', 'left'] as TablePos[]).map((pos) => {
          const p = posMap.get(pos);
          return (
            <span key={pos} className={`compass-mark compass-${pos} ${p && r.turn === p.seat && r.context !== 'ended' ? 'active' : ''} ${p ? '' : 'ghost'}`}>
              {p ? windName(p.wind) : '·'}
            </span>
          );
        })}
      </div>

      <div className="console-top">
        <div className="console-round">{r.roundLabel}</div>
        <div className="console-honba">{r.honba} 本场</div>
      </div>

      <div className="console-mid">
        <div className="wall-box">
          <small>牌山</small>
          <div className="wall-count">
            <strong>{r.remainingLive}</strong>
            <span>枚</span>
          </div>
          <div className="wall-bar" aria-hidden="true">
            {Array.from({ length: wallSegments }).map((_, i) => (
              <i key={i} className={i < onSegments ? 'on' : ''} />
            ))}
          </div>
        </div>

        <div className="console-emblem">
          <div className={`turn-orb ${r.pending ? 'calls' : ''} ${r.turn === game.mySeat && !r.pending ? 'mine' : ''}`}>
            <span>{r.context === 'ended' ? '终' : r.pending ? '判' : active ? windName(active.wind) : '巡'}</span>
          </div>
          <small className="turn-label">{statusLabel}</small>
        </div>

        <div className="stick-box">
          <small>立直棒</small>
          <div className="wall-count">
            <strong>{r.riichiSticks}</strong>
            <span>根</span>
          </div>
          <div className="stick-icons" aria-hidden="true">
            {Array.from({ length: Math.min(r.riichiSticks, 4) }).map((_, i) => (
              <i key={i} />
            ))}
          </div>
        </div>
      </div>

      <div className="console-dora">
        <div className="dora-label">
          <span>宝牌指示牌</span>
          <small>{r.kanCount > 0 ? `杠 ${r.kanCount}` : '赤宝牌'}</small>
        </div>
        <div className="dora-tiles">
          {[0, 1, 2, 3, 4].map((i) => {
            const ind = r.doraIndicators[i];
            return ind ? (
              <Tile key={i} tile={ind} size="xs" className="dora-ind" title={`宝牌指示牌：${ind}`} />
            ) : (
              <Tile key={i} tile="E" size="xs" faceDown className="dora-slot" />
            );
          })}
        </div>
      </div>
    </div>
  );
}

function CircleIcon({ name }: { name: 'log' | 'leave' | 'close' }) {
  if (name === 'close') return <span aria-hidden="true">×</span>;
  if (name === 'leave') {
    return (
      <svg viewBox="0 0 20 20" width="15" height="15" aria-hidden="true">
        <path d="M8 3H4.5A1.5 1.5 0 0 0 3 4.5v11A1.5 1.5 0 0 0 4.5 17H8M12.5 6.5 16 10l-3.5 3.5M16 10H7.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 20 20" width="15" height="15" aria-hidden="true">
      <path d="M4 5.5h12M4 10h12M4 14.5h8" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

export default function GameTable({ game, room, connected, onError, onLeave, onOpenSkillGuide }: GameTableProps) {
  const r = game.round;
  const mySeat = game.mySeat;
  const n = game.rules.playerCount;
  const spectating = Boolean(game.spectator);
  const me = r?.players[mySeat];

  const viewportRef = useRef<HTMLDivElement>(null);
  const scale = useStageScale(viewportRef);
  const busyRef = useRef(false);
  const [busy, setBusy] = useState(false);
  const [riichiMode, setRiichiMode] = useState(false);
  const [placeMode, setPlaceMode] = useState(false);
  const [promptPicked, setPromptPicked] = useState<number[]>([]);
  const [winPreview, setWinPreview] = useState<{
    mode: 'tsumo' | 'call';
    option?: CallOption;
    candidates: WinCandidate[];
    selected: number;
  } | null>(null);
  const [skillAnim, setSkillAnim] = useState<SkillActivationView | null>(null);
  const lastSkillAnimKeyRef = useRef('');
  const [showLogs, setShowLogs] = useState(false);
  const autoSentRef = useRef('');
  const clockSkewRef = useRef(0);
  const [clockNow, setClockNow] = useState(() => Date.now());

  const tcNow = game.timeControl?.serverNow ?? 0;
  useEffect(() => {
    if (game.timeControl) clockSkewRef.current = game.timeControl.serverNow - Date.now();
  }, [tcNow, game.version, game.timeControl]);

  useEffect(() => {
    setClockNow(Date.now());
    if (!game.timeControl?.active) return;
    const id = window.setInterval(() => setClockNow(Date.now()), 200);
    return () => window.clearInterval(id);
  }, [game.timeControl?.active, game.timeControl?.activeSeat, game.version]);

  useEffect(() => {
    setRiichiMode(false);
    setPlaceMode(false);
    setWinPreview(null);
  }, [game.version]);

  useEffect(() => {
    if (game.stage !== 'discard' && riichiMode) setRiichiMode(false);
    if (!game.actions.canPlaceWall && placeMode) setPlaceMode(false);
  }, [game.stage, riichiMode, game.actions.canPlaceWall, placeMode]);

  useEffect(() => {
    setPromptPicked([]);
  }, [game.prompt?.id]);

  useEffect(() => {
    const act = game.skillActivation;
    if (!act) return;
    const key = `${act.id}-${act.at}`;
    if (lastSkillAnimKeyRef.current === key) return;
    lastSkillAnimKeyRef.current = key;
    if (Date.now() - act.at > 6000) return;
    setSkillAnim(act);
    const duration = Math.max(400, act.durationMs || 1600);
    const timer = window.setTimeout(() => setSkillAnim(null), duration);
    return () => window.clearTimeout(timer);
  }, [game.skillActivation?.id, game.skillActivation?.at]);

  const sendAction = useCallback(
    async (action: GameAction) => {
      if (busyRef.current) return;
      busyRef.current = true;
      setBusy(true);
      const res = await emitAck('game:action', { action });
      busyRef.current = false;
      setBusy(false);
      if (!res.ok) onError(res.error ?? '操作失败');
    },
    [onError],
  );

  const handleLeave = () => {
    if (busyRef.current) return;
    onLeave();
  };

  const autoKey = r && !spectating && game.stage === 'discard' && r.turn === mySeat ? `${game.version}:${r.turn}` : '';

  useEffect(() => {
    if (!autoKey || !r || spectating || game.stage !== 'discard') return;
    const a = game.actions;
    if (!a.riichiOnlyDrawn || !a.canDiscard || a.canTsumo) return;
    if (a.ankanKinds.length > 0 || a.kakanKinds.length > 0 || a.canKita) return;
    const drawn = r.players[mySeat]?.drawnTile;
    if (!drawn) return;
    if (autoSentRef.current === autoKey) return;
    const timer = window.setTimeout(() => {
      autoSentRef.current = autoKey;
      void sendAction({ type: 'discard', tile: drawn });
    }, 520);
    return () => window.clearTimeout(timer);
  }, [autoKey, game.actions, game.stage, mySeat, r, sendAction, spectating]);

  if (!r || !me) {
    return (
      <div className="game-shell">
        <div className="game-loading">
          <div className="spinner" />
          <p>正在载入牌桌…</p>
        </div>
      </div>
    );
  }

  const actions = game.actions;
  const isMyTurn = !spectating && game.stage === 'discard' && r.turn === mySeat;
  const canAct = isMyTurn && actions.canDiscard;
  const inCalls = game.stage === 'calls';
  const pending = r.pending;
  const pendingFromMe = !spectating && pending?.from === mySeat;
  const showCallButtons = !spectating && inCalls && actions.calls.length > 0 && !actions.waiting;
  const activeSeat = pending ? pending.from : r.context !== 'ended' ? r.turn : -1;

  let hudStatus = '';
  if (game.stage === 'matchEnded') hudStatus = spectating ? '观战结束' : '对局结束';
  else if (game.stage === 'roundEnded') hudStatus = spectating ? '本局结束 · 等待玩家继续' : '本局结束';
  else if (game.stage === 'prompt') {
    const ps = game.promptSeat != null ? r.players[game.promptSeat] : null;
    hudStatus = game.prompt ? '请选择技能效果' : `等待 ${ps?.name ?? '玩家'} 进行技能选择…`;
  } else if (inCalls) hudStatus = spectating ? '观战中 · 等待鸣牌 / 荣和判定…' : pendingFromMe ? '等待其他玩家回应…' : '鸣牌 / 荣和判定中…';
  else hudStatus = isMyTurn ? '你的回合' : spectating ? `观战中 · 轮到 ${r.players[r.turn]?.name ?? ''}` : `轮到 ${r.players[r.turn]?.name ?? ''}`;

  const tc = game.timeControl;
  let think: { seat: number; stage: 'base' | 'extra'; seconds: number; ratio: number } | null = null;
  if (tc?.enabled && tc.active && tc.activeSeat != null && tc.baseDeadline != null && tc.extraDeadline != null) {
    const now = clockNow + clockSkewRef.current;
    const stage: 'base' | 'extra' = now < tc.baseDeadline ? 'base' : 'extra';
    const deadline = stage === 'base' ? tc.baseDeadline : tc.extraDeadline;
    const remaining = Math.max(0, deadline - now);
    const total = stage === 'base' ? Math.max(1, tc.baseSeconds * 1000) : Math.max(1, tc.extraDeadline - tc.baseDeadline);
    think = {
      seat: tc.activeSeat,
      stage,
      seconds: Math.ceil(remaining / 1000),
      ratio: Math.max(0, Math.min(1, remaining / total)),
    };
  }

  const clickTile = (tile: string, isDrawn: boolean) => {
    if (!canAct || busy) return;
    if (me.lockedKinds?.includes(kindOf(tile))) {
      onError('瞒天过海锁定的牌不能打出');
      return;
    }
    if (actions.riichiOnlyDrawn && !isDrawn) {
      onError('立直后只能摸切');
      return;
    }
    if (placeMode) {
      setPlaceMode(false);
      void sendAction({ type: 'placeWall', tile });
      return;
    }
    if (riichiMode) {
      if (!actions.riichiDiscardKinds.includes(kindOf(tile))) {
        onError('打出这张牌后未听牌，不能立直');
        return;
      }
      setRiichiMode(false);
      void sendAction({ type: 'discard', tile, riichi: true });
      return;
    }
    void sendAction({ type: 'discard', tile });
  };

  const submitPromptChoice = (choice: string) => {
    if (!game.prompt || busy) return;
    void sendAction({ type: 'skillChoice', promptId: game.prompt.id, choice });
  };

  const togglePromptTile = (index: number, tile: string) => {
    if (!game.prompt || busy) return;
    const need = game.prompt.selectCount ?? 1;
    if (need === 1) {
      void sendAction({ type: 'skillChoice', promptId: game.prompt.id, tiles: [tile] });
      return;
    }
    setPromptPicked((prev) => {
      if (prev.includes(index)) return prev.filter((i) => i !== index);
      if (prev.length >= need) return prev;
      return [...prev, index];
    });
  };

  const submitPromptTiles = () => {
    if (!game.prompt || busy) return;
    const chosen = promptPicked
      .map((idx) => game.prompt!.tiles?.find((t) => t.index === idx)?.tile)
      .filter((t): t is string => Boolean(t));
    if (chosen.length !== (game.prompt.selectCount ?? 1)) return;
    void sendAction({ type: 'skillChoice', promptId: game.prompt.id, tiles: chosen });
  };

  const needsWinPreview = (candidates: WinCandidate[] | undefined): boolean => {
    if (!candidates || candidates.length === 0) return false;
    return candidates.length > 1 || candidates.some((c) => Boolean(c.note || c.score.skillNote));
  };

  const openTsumoWin = () => {
    const candidates = actions.tsumoWinCandidates ?? [];
    if (!needsWinPreview(candidates)) {
      void sendAction({ type: 'tsumo' });
      return;
    }
    const sorted = [...candidates].sort((a, b) => b.score.total - a.score.total);
    setWinPreview({ mode: 'tsumo', candidates: sorted, selected: 0 });
  };

  const openCallWin = (opt: CallOption) => {
    const candidates = opt.winCandidates ?? [];
    if (!needsWinPreview(candidates)) {
      void sendAction({ type: 'call', optionId: opt.id });
      return;
    }
    const sorted = [...candidates].sort((a, b) => b.score.total - a.score.total);
    setWinPreview({ mode: 'call', option: opt, candidates: sorted, selected: 0 });
  };

  const confirmWinPreview = () => {
    if (!winPreview) return;
    const chosen = winPreview.candidates[winPreview.selected];
    const candidateId = chosen?.id ?? winPreview.selected;
    const preview = winPreview;
    setWinPreview(null);
    if (preview.mode === 'tsumo') {
      void sendAction({ type: 'tsumo', winCandidate: candidateId });
    } else if (preview.option) {
      void sendAction({ type: 'call', optionId: preview.option.id, winCandidate: candidateId });
    }
  };

  const renderCallButton = (opt: CallOption, index: number) => {
    const labelByType: Record<CallOption['type'], string> = {
      ron: '荣和',
      pon: '碰',
      kan: '杠',
      chi: '吃',
    };
    const sub =
      opt.type === 'ron' && opt.preview
        ? `${scoreShort(opt.preview)} · ${opt.preview.pointsLabel}`
        : opt.type === 'chi' && opt.chiTiles
          ? opt.chiTiles.map((t) => t.replace(/^0/, '赤')).join(' ')
          : kindLabel(kindOf(opt.tile));
    const cls =
      opt.type === 'ron' ? 'call-ron' : opt.type === 'chi' ? 'call-chi' : opt.type === 'pon' ? 'call-pon' : 'call-kan';
    return (
      <button
        key={`${opt.id}-${index}`}
        type="button"
        className={`action-btn ${cls}`}
        disabled={busy}
        onClick={() => (opt.type === 'ron' ? openCallWin(opt) : void sendAction({ type: 'call', optionId: opt.id }))}
      >
        <span>{labelByType[opt.type]}</span>
        <small>{sub}</small>
      </button>
    );
  };

  return (
    <div className={`game-shell ${spectating ? 'spectating' : ''}`}>
      {skillAnim && (
        <div className="skill-anim-layer" key={`${skillAnim.id}-${skillAnim.at}`} aria-live="polite">
          <div className="skill-anim-burst" aria-hidden="true" />
          <div className="skill-anim-kicker">
            {r.players[skillAnim.seat]?.name ?? '玩家'} · 发动技能
          </div>
          <div className="skill-anim-name">{SKILL_NAMES[skillAnim.skill] ?? skillAnim.name}</div>
        </div>
      )}
      <header className="game-hud">
        <div className="hud-left">
          <div className="hud-brand">
            <span className="brand-mark small">雀</span>
            <span className="hud-title">雀魂演武场</span>
          </div>
          <span className="hud-chip">房间 {room.id}</span>
          <span className="hud-chip accent">{modeName(game.rules)}</span>
          <span className="hud-chip">{r.roundLabel} · {r.honba}本场</span>
          {spectating && <span className="hud-chip watch">观战</span>}
        </div>
        <div className="hud-center">
          <span className={`hud-status-dot ${isMyTurn ? 'mine' : ''} ${inCalls ? 'calls' : ''} ${spectating ? 'watching' : ''}`} />
          <span className="hud-status-text">{hudStatus}</span>
          {think && (
            <span
              className={`think-chip ${think.stage} ${think.seconds <= 5 ? 'low' : ''}`}
              title={
                think.stage === 'base'
                  ? `基础思考时间（每回合 ${tc.baseSeconds}s）`
                  : `额外思考时间（正在消耗 ${r.players[think.seat]?.name ?? ''} 的整场共享额外时间池）`
              }
            >
              <span className="think-chip-label">{think.stage === 'base' ? '思考' : '额外'}</span>
              <b>{think.seconds}s</b>
              <i style={{ width: `${Math.round(think.ratio * 100)}%` }} />
            </span>
          )}
          {!think && skillAnim && tc?.enabled && (
            <span className="think-chip paused" title="技能动画播放期间暂停思考计时，不会消耗基础或额外思考时间">
              <span className="think-chip-label">思考</span>
              <b>暂停</b>
            </span>
          )}
        </div>
        <div className="hud-right">
          {!connected && <span className="conn-pill offline small"><span className="conn-dot" />重连中…</span>}
          <button type="button" className="hud-btn" onClick={onOpenSkillGuide}>
            技能
          </button>
          <button type="button" className={`hud-btn ${showLogs ? 'active' : ''}`} onClick={() => setShowLogs((v) => !v)}>
            <CircleIcon name="log" />
            牌谱
          </button>
          <button type="button" className="hud-btn danger" onClick={handleLeave}>
            <CircleIcon name="leave" />
            {spectating ? '退出观战' : '退出'}
          </button>
        </div>
      </header>

      <div className="table-viewport" ref={viewportRef}>
        <div
          className={`table-stage ${n === 3 ? 'is-sanma' : 'is-yonma'}`}
          style={{ transform: `translate(-50%, -50%) scale(${scale})` } as CSSProperties}
        >
          <div className="table-felt">
            <div className="felt-pattern" aria-hidden="true" />
            <div className="table-rim-glow" aria-hidden="true" />
          </div>

          <CenterConsole game={game} r={r} />

          {r.players.map((p) => {
            const pos = positionOf(p.seat, mySeat, n);
            if (pos === 'bottom') return null;
            return (
              <div key={`layer-${p.seat}`} className={`opp-layer opp-${pos}`}>
                <OpponentHand player={p} pos={pos} />
                <PlayerTag player={p} game={game} variant="compact" active={r.context !== 'ended' && activeSeat === p.seat} />
                <MeldsZone player={p} pos={pos} />
                <River player={p} pos={pos} />
              </div>
            );
          })}

          {me && positionOf(mySeat, mySeat, n) === 'bottom' && (
            <>
              <div className="bottom-tag">
                <PlayerTag
                  player={me}
                  game={game}
                  variant="me"
                  active={r.context !== 'ended' && activeSeat === mySeat}
                  hideYouBadge={spectating}
                />
              </div>
              <MeldsZone player={me} pos="bottom" />
              <River player={me} pos="bottom" />
            </>
          )}

          {spectating ? (
            <div className="hand-bottom spectator-hand" aria-label={`${me.name} 的手牌（${me.concealedCount} 张）`}>
              {Array.from({ length: me.concealedCount }).map((_, i) => (
                <Tile key={i} tile="E" size="xl" faceDown />
              ))}
            </div>
          ) : (
            <div className={`hand-bottom ${canAct ? 'can-act' : ''} ${riichiMode ? 'riichi-selecting' : ''} ${placeMode ? 'place-selecting' : ''}`}>
            {(me.hand ?? []).map((t, i) => {
              const candidate = actions.riichiDiscardKinds.includes(kindOf(t));
              const lockedByRiichi = actions.riichiOnlyDrawn && canAct;
              const lockedBySkill = Boolean(me.lockedKinds?.includes(kindOf(t)));
              const clickable = canAct && !busy && !lockedByRiichi && !lockedBySkill && (!riichiMode || candidate);
              return (
                <Tile
                  key={`${t}-${i}`}
                  tile={t}
                  size="xl"
                  onClick={clickable ? () => clickTile(t, false) : undefined}
                  disabled={!clickable}
                  highlighted={(riichiMode && candidate) || placeMode}
                  dimmed={(riichiMode && !candidate) || lockedBySkill}
                  className={`${lockedByRiichi ? 'riichi-locked' : ''} ${lockedBySkill ? 'skill-locked' : ''}`}
                />
              );
            })}
            {me.drawnTile &&
              (() => {
                const drawnCandidate = actions.riichiDiscardKinds.includes(kindOf(me.drawnTile));
                const drawnClickable = canAct && !busy && (!riichiMode || drawnCandidate);
                return (
                  <div className="drawn-slot">
                    <Tile
                      tile={me.drawnTile}
                      size="xl"
                      onClick={drawnClickable ? () => clickTile(me.drawnTile!, true) : undefined}
                      disabled={!drawnClickable}
                      highlighted={riichiMode ? canAct && drawnCandidate : isMyTurn}
                      className="drawn-tile"
                    />
                  </div>
                );
              })()}
            </div>
          )}

          {!spectating && (game.stage === 'calls' || isMyTurn) && (
            <div className={`action-bar ${riichiMode ? 'riichi-mode' : ''}`}>
              {game.stage === 'discard' && isMyTurn && riichiMode && (
                <>
                  <div className="riichi-banner">
                    <span className="riichi-seal">立直</span>
                    请选择一张高亮的牌打出以宣告立直
                  </div>
                  <button type="button" className="action-btn ghost" disabled={busy} onClick={() => setRiichiMode(false)}>
                    取消立直
                  </button>
                </>
              )}
              {game.stage === 'discard' && isMyTurn && placeMode && (
                <>
                  <div className="riichi-banner">
                    <span className="riichi-seal place">置</span>
                    倒反天罡：请选择一张手牌暗置入牌山最前端（不进入牌河）
                  </div>
                  <button type="button" className="action-btn ghost" disabled={busy} onClick={() => setPlaceMode(false)}>
                    取消
                  </button>
                </>
              )}
              {game.stage === 'discard' && isMyTurn && !riichiMode && !placeMode && (
                <>
                  {actions.canTsumo && actions.tsumoPreview && (
                    <button
                      type="button"
                      className="action-btn tsumo"
                      disabled={busy}
                      onClick={openTsumoWin}
                    >
                      <span>{actions.winMethod === 'ron' ? '荣和' : '自摸'}</span>
                      <small>
                        {scoreShort(actions.tsumoPreview)} · {actions.tsumoPreview.pointsLabel}
                      </small>
                    </button>
                  )}
                  {actions.canRiichi && (
                    <button
                      type="button"
                      className="action-btn riichi"
                      disabled={busy}
                      onClick={() => setRiichiMode(true)}
                    >
                      <span>立直</span>
                      <small>宣言听牌 · 1000 点</small>
                    </button>
                  )}
                  {actions.ankanKinds.map((k) => (
                    <button
                      key={`ankan-${k}`}
                      type="button"
                      className="action-btn kan"
                      disabled={busy}
                      onClick={() => void sendAction({ type: 'ankan', kind: k })}
                    >
                      <span>暗杠</span>
                      <small>{kindLabel(k)}</small>
                    </button>
                  ))}
                  {actions.kakanKinds.map((k) => (
                    <button
                      key={`kakan-${k}`}
                      type="button"
                      className="action-btn kan"
                      disabled={busy}
                      onClick={() => void sendAction({ type: 'kakan', kind: k })}
                    >
                      <span>加杠</span>
                      <small>{kindLabel(k)}</small>
                    </button>
                  ))}
                  {actions.canKita && (
                    <button
                      type="button"
                      className="action-btn kita"
                      disabled={busy}
                      onClick={() => void sendAction({ type: 'kita' })}
                    >
                      <span>拔北</span>
                      <small>+1 番 · 摸岭上牌</small>
                    </button>
                  )}
                  {actions.canPlaceWall && (
                    <button
                      type="button"
                      className="action-btn ghost place"
                      disabled={busy}
                      onClick={() => {
                        setRiichiMode(false);
                        setPlaceMode(true);
                      }}
                    >
                      <span>暗置入牌山</span>
                      <small>倒反天罡 · 不进入牌河</small>
                    </button>
                  )}
                  {actions.canKyushu && (
                    <button
                      type="button"
                      className="action-btn ghost warn"
                      disabled={busy}
                      onClick={() => void sendAction({ type: 'kyushu' })}
                      title="宣告九种九牌途中流局（庄家连庄）"
                    >
                      <span>九种九牌</span>
                      <small>途中流局</small>
                    </button>
                  )}
                  {actions.riichiOnlyDrawn &&
                    !actions.canTsumo &&
                    actions.ankanKinds.length === 0 &&
                    actions.kakanKinds.length === 0 &&
                    !actions.canKita && <div className="auto-hint">立直中 · 自动摸切</div>}
                </>
              )}
              {game.stage === 'calls' &&
                (showCallButtons ? (
                  <>
                    {actions.calls
                      .slice()
                      .sort((a, b) => {
                        const rank = (t: CallOption['type']) => (t === 'ron' ? 0 : t === 'kan' ? 1 : t === 'pon' ? 2 : 3);
                        return rank(a.type) - rank(b.type);
                      })
                      .map(renderCallButton)}
                    <button
                      type="button"
                      className="action-btn ghost"
                      disabled={busy}
                      onClick={() => void sendAction({ type: 'pass' })}
                    >
                      <span>跳过</span>
                      <small>Pass</small>
                    </button>
                  </>
                ) : (
                  <div className={`waiting-prompt ${actions.waiting || pendingFromMe ? '' : 'subtle'}`}>
                    <span className="pulse-dot" />
                    {actions.waiting
                      ? '已选择，等待其他玩家回应…'
                      : pendingFromMe
                        ? '已宣告，等待其他玩家回应…'
                        : `等待 ${pending ? r.players[pending.from]?.name : ''} 的牌 — 鸣牌 / 荣和判定中…`}
                  </div>
                ))}
            </div>
          )}
        </div>

        {showLogs && (
          <aside className="log-drawer">
            <div className="log-head">
              <div>
                <div className="panel-kicker">PLAY LOG</div>
                <h3>牌谱记录</h3>
              </div>
              <button type="button" className="icon-close" onClick={() => setShowLogs(false)} aria-label="关闭牌谱">
                ×
              </button>
            </div>
            <div className="log-list">
              {r.logs.length === 0 ? (
                <p className="log-empty">暂无记录</p>
              ) : (
                r.logs
                  .slice()
                  .reverse()
                  .map((text, i) => (
                    <div key={`${i}-${text}`} className="log-item">
                      <span className="log-bullet" />
                      <p>{text}</p>
                    </div>
                  ))
              )}
            </div>
          </aside>
        )}
      </div>

      {winPreview && (
        <div className="skill-prompt-layer win-preview-layer">
          <div className="skill-prompt-card win-preview-card">
            <div className="panel-kicker">WIN PREVIEW · 按得点从高到低</div>
            <h3>选择本局和牌方案</h3>
            {winPreview.candidates.map((cand, idx) => {
              const s = cand.score;
              const winIdx = cand.logicalHand.lastIndexOf(cand.logicalWinTile);
              return (
                <button
                  key={`${cand.id}-${idx}`}
                  type="button"
                  className={`win-candidate ${winPreview.selected === idx ? 'selected' : ''}`}
                  onClick={() => setWinPreview({ ...winPreview, selected: idx })}
                >
                  <div className="win-candidate-head">
                    <span className="win-candidate-rank">#{idx + 1}</span>
                    <span className="win-candidate-note">{cand.note ?? s.skillNote ?? '常规和牌'}</span>
                    <strong className="win-candidate-points">{formatPoints(s.total)} 点</strong>
                  </div>
                  <div className="win-candidate-meta">
                    {s.yakuman.length > 0
                      ? s.yakuman.map((y, i) => (
                          <span key={i} className="score-chip yakuman">
                            {y.name}
                            {y.yakuman > 1 ? ` ×${y.yakuman}` : ''}
                          </span>
                        ))
                      : s.yaku.map((y, i) => (
                          <span key={i} className={`score-chip ${y.name.includes('宝牌') ? 'dora' : ''}`}>
                            {y.name} <b>+{y.han}</b>
                          </span>
                        ))}
                    <span className="win-candidate-summary">
                      {s.yakuman.length > 0
                        ? s.limitLabel
                        : `${s.han}番 ${s.fu}符${s.limitLabel ? ` · ${s.limitLabel}` : ''}`}
                      {' · '}
                      {s.pointsLabel}
                    </span>
                  </div>
                  <div className="win-candidate-hand" aria-label="替代后的和牌手牌">
                    {cand.logicalHand.map((t, i) => (
                      <Tile
                        key={`${t}-${i}`}
                        tile={t}
                        size="sm"
                        highlighted={i === winIdx}
                        className={i === winIdx ? 'winning-tile' : ''}
                      />
                    ))}
                  </div>
                  {s.groups && s.groups.length > 0 && (
                    <div className="win-candidate-groups">
                      {s.groups.map((g, gi) => (
                        <span key={gi} className={`win-group win-group-${g.type}`}>
                          {g.tiles.map((t, ti) => (
                            <Tile key={`${t}-${ti}`} tile={t} size="xs" />
                          ))}
                        </span>
                      ))}
                    </div>
                  )}
                </button>
              );
            })}
            <div className="win-preview-actions">
              <button type="button" className="primary-btn" disabled={busy} onClick={confirmWinPreview}>
                按此方案和牌
              </button>
              <button type="button" className="ghost-btn" disabled={busy} onClick={() => setWinPreview(null)}>
                取消
              </button>
            </div>
          </div>
        </div>
      )}

      {!spectating && game.prompt && (
        <div className="skill-prompt-layer">
          <div className="skill-prompt-card">
            <div className="panel-kicker">SKILL · {SKILL_NAMES[game.prompt.skill] ?? game.prompt.skill}</div>
            <h3>{game.prompt.title}</h3>
            {game.prompt.message && <p className="skill-prompt-msg">{game.prompt.message}</p>}
            {game.prompt.kind === 'tiles' ? (
              <>
                <div className="skill-prompt-tiles">
                  {(game.prompt.tiles ?? []).map((c) => {
                    const picked = promptPicked.includes(c.index);
                    return (
                      <button
                        key={`${c.index}-${c.tile}`}
                        type="button"
                        className={`skill-prompt-tile ${picked ? 'selected' : ''}`}
                        disabled={busy}
                        onClick={() => togglePromptTile(c.index, c.tile)}
                      >
                        <Tile tile={c.tile} size="md" selected={picked} />
                      </button>
                    );
                  })}
                </div>
                {(game.prompt.selectCount ?? 1) > 1 && (
                  <button
                    type="button"
                    className="primary-btn"
                    disabled={busy || promptPicked.length !== (game.prompt.selectCount ?? 1)}
                    onClick={submitPromptTiles}
                  >
                    确认（已选 {promptPicked.length} / {game.prompt.selectCount ?? 1}）
                  </button>
                )}
              </>
            ) : (
              <div className="skill-prompt-choices">
                {(game.prompt.choices ?? []).map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className={`skill-choice-btn ${c.id === 'yes' || c.id === 'win' ? 'primary' : ''}`}
                    disabled={busy}
                    onClick={() => submitPromptChoice(c.id)}
                  >
                    <strong>{c.label}</strong>
                    {c.detail && <small>{c.detail}</small>}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {(game.stage === 'roundEnded' || game.stage === 'matchEnded') && (
        <ResultModal
          game={game}
          room={room}
          busy={busy}
          onAction={(action) => void sendAction(action)}
          onLeave={handleLeave}
          onError={onError}
        />
      )}
    </div>
  );
}
