import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  ClientDiscardView,
  ClientMeldView,
  MatchDetail,
  ReplayFrameView,
  ReplaySnapshot,
  ReplaySnapshotPlayer,
  ReplaySnapshotRound,
  RoundResultView,
  Tile as TileCode,
} from '../types';
import { apiRequest } from '../socket';
import { formatPoints, modeShort, windName } from '../lib/tiles';
import { SKILL_NAMES } from '../types';
import Tile from './Tile';

interface ReplayModalProps {
  matchId: number;
  token: string;
  onClose: () => void;
  onError: (message: string) => void;
}

type TablePos = 'bottom' | 'right' | 'top' | 'left';

const EVENT_LABELS: Record<string, string> = {
  handStart: '新局开始',
  discard: '出牌',
  call: '鸣牌',
  pass: '跳过',
  tsumo: '自摸',
  ankan: '暗杠',
  kakan: '加杠',
  kita: '拔北',
  kyushu: '九种九牌',
  ready: '准备',
  placeWall: '暗置入牌山',
  skillChoice: '技能选择',
  roundEnd: '本局结束',
  matchEnd: '终局',
};

function eventLabel(type: string): string {
  return EVENT_LABELS[type] ?? type;
}

function positionOf(seat: number, viewSeat: number, playerCount: number): TablePos {
  const rel = (seat - viewSeat + playerCount) % playerCount;
  if (rel === 0) return 'bottom';
  if (playerCount === 4) {
    if (rel === 1) return 'right';
    if (rel === 2) return 'top';
    return 'left';
  }
  return rel === 1 ? 'right' : 'left';
}

function ReplayTag({ player, active, bottom }: { player: ReplaySnapshotPlayer; active: boolean; bottom?: boolean }) {
  return (
    <div className={`player-tag ${bottom ? 'me' : 'compact'} wind-${player.wind} ${active ? 'active' : ''}`}>
      <span className={`wind-badge wind-${player.wind} ${player.dealer ? 'dealer' : ''}`}>
        {windName(player.wind)}
        {player.dealer && <i>亲</i>}
      </span>
      <div className="tag-main">
        <div className="tag-name-line">
          <span className="tag-name" title={player.name}>{player.name}</span>
          {player.riichi && <span className="mini-tag riichi">{player.doubleRiichi ? '两立直' : '立直'}</span>}
          {player.ippatsu && <span className="mini-tag ippatsu">一发</span>}
          {(player.tempFuriten || player.riichiFuriten) && <span className="mini-tag furiten">振听</span>}
          {player.skill && <span className="mini-tag skill-tag">{SKILL_NAMES[player.skill] ?? player.skill}</span>}
        </div>
        <div className="tag-points">
          {formatPoints(player.points)}
          <small>点</small>
        </div>
        {player.tenpai && player.waits.length > 0 && (
          <div className="tag-waits">
            听牌 <b>{player.waits.length}</b> 种
          </div>
        )}
      </div>
    </div>
  );
}

function ReplayRiver({ player, pos }: { player: ReplaySnapshotPlayer; pos: TablePos }) {
  return (
    <div className={`river river-${pos}`} aria-label={`${player.name} 的牌河`}>
      {player.discards.map((d: ClientDiscardView, i: number) => (
        <div key={`${d.tile}-${i}`} className={`river-cell ${d.riichi ? 'riichi-decl' : ''} ${d.called ? 'called' : ''}`}>
          <Tile tile={d.tile} size="sm" rotated={d.riichi} dimmed={d.called} className={d.riichi ? 'riichi-tile' : ''} />
          {d.called && <span className="called-mark">鸣</span>}
        </div>
      ))}
    </div>
  );
}

function ReplayMeld({ meld }: { meld: ClientMeldView }) {
  const label =
    meld.type === 'ankan' ? '暗杠' : meld.type === 'kakan' ? '加杠' : meld.type === 'minkan' ? '明杠' : meld.type === 'pon' ? '碰' : '吃';
  return (
    <div className={`melds-group meld-${meld.type}`}>
      {meld.tiles.map((t, i) => {
        const innerAnkan = meld.type === 'ankan' && (i === 1 || i === 2);
        const called = meld.type !== 'ankan' && t === meld.calledTile;
        return <Tile key={`${t}-${i}`} tile={t} size="sm" faceDown={innerAnkan} className={called ? 'called' : ''} />;
      })}
      <span className="meld-tag">{label}</span>
    </div>
  );
}

function ReplayMelds({ player, pos }: { player: ReplaySnapshotPlayer; pos: TablePos }) {
  const hasAny = player.melds.length > 0 || player.kita.length > 0;
  return (
    <div className={`melds-zone zone-${pos} ${hasAny ? '' : 'empty'}`}>
      {player.kita.length > 0 && (
        <div className="melds-group meld-kita">
          {player.kita.map((_, i) => (
            <Tile key={i} tile="N" size="sm" />
          ))}
          <span className="meld-tag">拔北 ×{player.kita.length}</span>
        </div>
      )}
      {player.melds.map((m, i) => (
        <ReplayMeld key={`${m.type}-${i}`} meld={m} />
      ))}
    </div>
  );
}

function ReplayHand({
  player,
  pos,
  winTile,
}: {
  player: ReplaySnapshotPlayer;
  pos: TablePos;
  winTile: TileCode | null;
}) {
  const winIndex = winTile ? player.hand.lastIndexOf(winTile) : -1;
  if (pos === 'bottom') {
    return (
      <div className="hand-bottom replay-hand-bottom" aria-label={`${player.name} 的手牌`}>
        {player.hand.map((t, i) => (
          <Tile key={`${t}-${i}`} tile={t} size="xl" highlighted={i === winIndex} />
        ))}
      </div>
    );
  }
  return (
    <div className={`replay-hand-row replay-hand-${pos}`} aria-label={`${player.name} 的手牌`}>
      {player.hand.map((t, i) => (
        <Tile key={`${t}-${i}`} tile={t} size="xs" highlighted={i === winIndex} />
      ))}
    </div>
  );
}

function ReplayCenter({ round, snap, n }: { round: ReplaySnapshotRound; snap: ReplaySnapshot; n: number }) {
  const fullWall = n === 4 ? 69 : 50;
  const segments = 18;
  const onSegments = Math.max(0, Math.min(segments, Math.ceil((round.remainingLive / fullWall) * segments)));
  const ended = snap.stage === 'roundEnded' || snap.stage === 'matchEnded';
  const turnPlayer = round.players.find((p) => p.seat === round.turn);
  return (
    <div className="center-console replay-console">
      <div className="console-top">
        <div className="console-round">{round.roundLabel}</div>
        <div className="console-honba">{round.honba} 本场</div>
      </div>
      <div className="console-mid">
        <div className="wall-box">
          <small>牌山</small>
          <div className="wall-count">
            <strong>{round.remainingLive}</strong>
            <span>枚</span>
          </div>
          <div className="wall-bar" aria-hidden="true">
            {Array.from({ length: segments }).map((_, i) => (
              <i key={i} className={i < onSegments ? 'on' : ''} />
            ))}
          </div>
        </div>
        <div className="console-emblem">
          <div className={`turn-orb ${ended ? '' : 'mine'}`}>
            <span>{ended ? '终' : turnPlayer ? windName(turnPlayer.wind) : '巡'}</span>
          </div>
          <small className="turn-label">{ended ? (snap.stage === 'matchEnded' ? '终局' : '本局结束') : `轮 ${turnPlayer?.name ?? ''}`}</small>
        </div>
        <div className="stick-box">
          <small>立直棒</small>
          <div className="wall-count">
            <strong>{round.riichiSticks}</strong>
            <span>根</span>
          </div>
          <div className="stick-icons" aria-hidden="true">
            {Array.from({ length: Math.min(round.riichiSticks, 4) }).map((_, i) => (
              <i key={i} />
            ))}
          </div>
        </div>
      </div>
      <div className="console-dora">
        <div className="dora-label">
          <span>宝牌指示牌</span>
          <small>{round.kanCount > 0 ? `杠 ${round.kanCount}` : '回放'}</small>
        </div>
        <div className="dora-tiles">
          {[0, 1, 2, 3, 4].map((i) => {
            const ind = round.doraIndicators[i];
            return ind ? (
              <Tile key={i} tile={ind} size="xs" className="dora-ind" />
            ) : (
              <Tile key={i} tile="E" size="xs" faceDown className="dora-slot" />
            );
          })}
        </div>
      </div>
    </div>
  );
}

function ResultStrip({ result, players }: { result: RoundResultView; players: ReplaySnapshotPlayer[] }) {
  const nameOf = (seat: number | null) => (seat == null ? '—' : players.find((p) => p.seat === seat)?.name ?? `座位 ${seat + 1}`);
  if (result.winners.length === 0) {
    return (
      <div className="replay-result-strip">
        <span className={`history-round-kind kind-${result.reason}`}>
          {result.reason === 'abortive' ? '途中流局' : '荒牌流局'}
        </span>
        <span className="replay-result-msg">{result.message}</span>
      </div>
    );
  }
  return (
    <div className="replay-result-strip">
      {result.winners.map((w, wi) => {
        const method =
          w.winningTile === ''
            ? '流局满贯'
            : result.via === 'chankan'
              ? '抢杠'
              : result.via === 'robbing-kita'
                ? '抢北'
                : result.via === 'robbing-ankan'
                  ? '抢暗杠'
                  : w.tsumo
                    ? '自摸'
                    : '荣和';
        return (
          <div key={wi} className="replay-result-item">
            <span className={`win-method ${w.tsumo ? 'tsumo' : 'ron'}`}>{method}</span>
            <strong>{nameOf(w.seat)}</strong>
            {w.from != null && <span className="replay-result-from">放铳 {nameOf(w.from)}</span>}
            <span className="replay-result-yaku">
              {w.score.yakuman.length > 0
                ? w.score.yakuman.map((y) => `${y.name}${y.yakuman > 1 ? `×${y.yakuman}` : ''}`).join(' · ')
                : w.score.yaku.map((y) => `${y.name}${y.han > 1 ? y.han + '番' : ''}`).join(' · ')}
            </span>
            <span className="replay-result-points">
              {w.score.limitLabel ? `${w.score.limitLabel} · ` : ''}
              {formatPoints(w.score.total)} 点
            </span>
          </div>
        );
      })}
    </div>
  );
}

export default function ReplayModal({ matchId, token, onClose, onError }: ReplayModalProps) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [match, setMatch] = useState<MatchDetail | null>(null);
  const [frames, setFrames] = useState<ReplayFrameView[]>([]);
  const [frameIndex, setFrameIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [viewSeat, setViewSeat] = useState(0);
  const [scale, setScale] = useState(0.8);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      setLoading(true);
      setError(null);
      const res = await apiRequest<{ match: MatchDetail; frames: ReplayFrameView[] }>(`/api/matches/${matchId}/replay`, { token });
      if (cancelled) return;
      setLoading(false);
      if (!res.ok || !res.match) {
        const msg = res.error ?? '加载回放失败';
        setError(msg);
        onError(msg);
        return;
      }
      setMatch(res.match);
      setFrames(res.frames ?? []);
      setFrameIndex(0);
      setPlaying(false);
      setViewSeat(0);
    })();
    return () => {
      cancelled = true;
    };
  }, [matchId, token, onError]);

  // Auto-play loop.
  useEffect(() => {
    if (!playing || frames.length === 0) return;
    if (frameIndex >= frames.length - 1) {
      setPlaying(false);
      return;
    }
    const delay = Math.max(60, Math.round(950 / speed));
    const id = window.setTimeout(() => {
      setFrameIndex((i) => Math.min(frames.length - 1, i + 1));
    }, delay);
    return () => window.clearTimeout(id);
  }, [playing, frameIndex, speed, frames.length]);

  // Fit the 1280x800 stage into the available viewport area.
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const update = () => {
      const w = el.clientWidth - 16;
      const h = el.clientHeight - 16;
      if (w > 0 && h > 0) setScale(Math.max(0.2, Math.min(w / 1280, h / 800)));
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    window.addEventListener('resize', update);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', update);
    };
  }, [loading, frames.length]);

  const step = useCallback(
    (delta: number) => {
      setPlaying(false);
      setFrameIndex((i) => Math.max(0, Math.min(frames.length - 1, i + delta)));
    },
    [frames.length],
  );

  const jumpRoundEnd = useCallback(
    (dir: 1 | -1) => {
      setPlaying(false);
      if (frames.length === 0) return;
      if (dir === 1) {
        const next = frames.findIndex((f, i) => i > frameIndex && (f.snapshot.stage === 'roundEnded' || f.snapshot.stage === 'matchEnded'));
        setFrameIndex(next >= 0 ? next : frames.length - 1);
      } else {
        for (let i = frameIndex - 1; i >= 0; i--) {
          if (frames[i].snapshot.stage === 'roundEnded' || frames[i].snapshot.stage === 'matchEnded') {
            setFrameIndex(i);
            return;
          }
        }
        setFrameIndex(0);
      }
    },
    [frames, frameIndex],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT') return;
      if (e.key === 'Escape') {
        onClose();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        step(-1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        step(1);
      } else if (e.key === ' ') {
        e.preventDefault();
        setPlaying((p) => !p);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, step]);

  const frame = frames[frameIndex] ?? null;
  const snap: ReplaySnapshot | null = frame?.snapshot ?? null;
  const round = snap?.round ?? null;
  const n = match?.rules.playerCount ?? round?.players.length ?? 4;
  const players = round?.players ?? [];
  const bottomSeat = Math.min(viewSeat, Math.max(0, n - 1));
  const bottomPlayer = players.find((p) => p.seat === bottomSeat) ?? null;
  const winnerTiles = useMemo(() => {
    const map = new Map<number, TileCode>();
    for (const w of snap?.roundResult?.winners ?? []) {
      if (w.winningTile) map.set(w.seat, w.winningTile);
    }
    return map;
  }, [snap?.roundResult]);
  const finalResult = snap?.finalResult ?? null;
  const activeSeat = snap && snap.stage !== 'roundEnded' && snap.stage !== 'matchEnded' ? round?.turn ?? null : null;
  const hasReplay = frames.length > 0;

  return (
    <div className="modal-backdrop replay-backdrop" onClick={onClose}>
      <div className="replay-modal" onClick={(e) => e.stopPropagation()}>
        <div className="replay-head">
          <div>
            <div className="panel-kicker">
              REPLAY{match ? ` · #${match.id} · ${modeShort(match.rules)} · 房间 ${match.roomCode}` : ''}
            </div>
            <h2>牌谱回放</h2>
          </div>
          <div className="replay-head-meta">
            {round && (
              <span className="replay-round-badge">
                {round.roundLabel} · {round.honba} 本场
              </span>
            )}
            {hasReplay && (
              <span className="replay-frame-count">
                {frameIndex + 1} / {frames.length}
              </span>
            )}
            <button type="button" className="icon-close" onClick={onClose} aria-label="关闭回放">
              ×
            </button>
          </div>
        </div>

        {loading && (
          <div className="replay-state">
            <div className="spinner" />
            <p>正在载入回放数据…</p>
          </div>
        )}

        {!loading && error && (
          <div className="replay-state">
            <div className="empty-mark">放</div>
            <p>{error}</p>
            <button type="button" className="secondary-btn" onClick={onClose}>
              返回牌谱
            </button>
          </div>
        )}

        {!loading && !error && !hasReplay && (
          <div className="replay-state">
            <div className="empty-mark">旧</div>
            <strong>该牌谱暂无逐帧回放</strong>
            <p>这是一份旧版牌谱记录（录制于回放功能上线前）。你仍然可以在牌谱详情中查看每局的手牌、役种、点数变化与完整行动日志；新完成的对局都会自动保存回放。</p>
            <button type="button" className="secondary-btn" onClick={onClose}>
              返回牌谱
            </button>
          </div>
        )}

        {!loading && !error && hasReplay && snap && round && (
          <>
            <div className="replay-stage-wrap" ref={wrapRef}>
              <div
                className={`table-stage replay-stage ${n === 3 ? 'is-sanma' : 'is-yonma'}`}
                style={{ transform: `translate(-50%, -50%) scale(${scale})` }}
              >
                <div className="table-felt">
                  <div className="felt-pattern" aria-hidden="true" />
                  <div className="table-rim-glow" aria-hidden="true" />
                </div>
                <ReplayCenter round={round} snap={snap} n={n} />
                {players.map((p) => {
                  const pos = positionOf(p.seat, bottomSeat, n);
                  if (pos === 'bottom') return null;
                  return (
                    <div key={`p-${p.seat}`} className={`opp-layer opp-${pos}`}>
                      <ReplayHand player={p} pos={pos} winTile={winnerTiles.get(p.seat) ?? null} />
                      <ReplayTag player={p} active={activeSeat === p.seat} />
                      <ReplayMelds player={p} pos={pos} />
                      <ReplayRiver player={p} pos={pos} />
                    </div>
                  );
                })}
                {bottomPlayer && (
                  <>
                    <div className="bottom-tag">
                      <ReplayTag player={bottomPlayer} active={activeSeat === bottomPlayer.seat} bottom />
                    </div>
                    <ReplayMelds player={bottomPlayer} pos="bottom" />
                    <ReplayRiver player={bottomPlayer} pos="bottom" />
                    <ReplayHand player={bottomPlayer} pos="bottom" winTile={winnerTiles.get(bottomPlayer.seat) ?? null} />
                  </>
                )}
              </div>
            </div>

            <div className="replay-info-row">
              <span className={`replay-event-pill ev-${frame.type}`}>{eventLabel(frame.type)}</span>
              <span className="replay-summary-text">{frame.summary || '—'}</span>
              {finalResult && snap.stage === 'matchEnded' && (
                <span className="replay-final-chip">终局：{finalResult.reason}</span>
              )}
            </div>
            {snap.roundResult && <ResultStrip result={snap.roundResult} players={players} />}
            {finalResult && snap.stage === 'matchEnded' && (
              <div className="replay-standings-line">
                {finalResult.standings.map((s) => (
                  <span key={s.seat} className={s.rank === 1 ? 'first' : ''}>
                    {s.rank}位 {s.name} {formatPoints(s.points)}（{s.finalScore > 0 ? '+' : ''}
                    {s.finalScore.toFixed(1)}）
                  </span>
                ))}
              </div>
            )}

            <div className="replay-controls">
              <div className="replay-btn-group">
                <button type="button" className="ghost-btn small" onClick={() => { setPlaying(false); setFrameIndex(0); }} disabled={frameIndex === 0} title="回到开场">
                  开场
                </button>
                <button type="button" className="ghost-btn small" onClick={() => jumpRoundEnd(-1)} disabled={frameIndex === 0} title="跳到上一局结束画面">
                  上一局末
                </button>
                <button type="button" className="ghost-btn small" onClick={() => step(-1)} disabled={frameIndex === 0} title="上一手（←）">
                  上一手
                </button>
                <button
                  type="button"
                  className="primary-btn replay-play-btn"
                  onClick={() => {
                    if (frameIndex >= frames.length - 1) setFrameIndex(0);
                    setPlaying((p) => !p);
                  }}
                >
                  {playing ? '暂停' : '播放'}
                </button>
                <button type="button" className="ghost-btn small" onClick={() => step(1)} disabled={frameIndex >= frames.length - 1} title="下一手（→）">
                  下一手
                </button>
                <button type="button" className="ghost-btn small" onClick={() => jumpRoundEnd(1)} disabled={frameIndex >= frames.length - 1} title="跳到下一局结束画面">
                  下一局末
                </button>
                <button type="button" className="ghost-btn small" onClick={() => { setPlaying(false); setFrameIndex(frames.length - 1); }} disabled={frameIndex >= frames.length - 1} title="跳到终局">
                  终局
                </button>
              </div>
              <input
                className="replay-slider"
                type="range"
                min={0}
                max={Math.max(0, frames.length - 1)}
                step={1}
                value={frameIndex}
                onChange={(e) => {
                  setPlaying(false);
                  setFrameIndex(Number(e.target.value));
                }}
                aria-label="回放进度"
              />
              <div className="replay-options">
                <div className="replay-speed" role="group" aria-label="播放速度">
                  {[0.5, 1, 2, 4].map((s) => (
                    <button key={s} type="button" className={speed === s ? 'active' : ''} onClick={() => setSpeed(s)}>
                      {s}x
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  className="ghost-btn small"
                  onClick={() => setViewSeat((v) => (v + 1) % n)}
                  title="切换回放视角（决定哪位玩家在下方）"
                >
                  视角：{players.find((p) => p.seat === bottomSeat)?.name ?? `座位 ${bottomSeat + 1}`}
                </button>
              </div>
            </div>
            <div className="replay-hint">快捷键：← / → 逐手，空格 播放 / 暂停，Esc 关闭；底部进度条可拖动到任意时刻。</div>
          </>
        )}
      </div>
    </div>
  );
}
