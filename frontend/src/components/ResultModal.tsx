import { useEffect, useState } from 'react';
import type {
  ClientPlayerView,
  FinalResultView,
  GameAction,
  GamePush,
  RevealedHand,
  RoundResultView,
  RoomView,
  ScoreResult,
  WinnerInfo,
} from '../types';
import { emitAck } from '../socket';
import { formatPoints, formatScore, kindLabels, tileLabel, windName } from '../lib/tiles';
import Tile from './Tile';

interface ResultModalProps {
  game: GamePush;
  room: RoomView;
  busy: boolean;
  onAction: (action: GameAction) => void;
  onLeave: () => void;
  onError: (message: string) => void;
}

function useCountdown(target: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (target == null) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(id);
  }, [target]);
  if (target == null) return 0;
  return Math.max(0, Math.ceil((target - now) / 1000));
}

function seatName(game: GamePush, seat: number): string {
  const p = game.round?.players[seat];
  return p ? `${windName(p.wind)}家 · ${p.name}` : `座位 ${seat + 1}`;
}

function deltaText(delta: number): string {
  if (delta === 0) return '±0';
  return `${delta > 0 ? '+' : '-'}${formatPoints(Math.abs(delta))}`;
}

function ScoreChips({ score }: { score: ScoreResult }) {
  if (score.yakuman.length > 0) {
    return (
      <div className="score-chips">
        {score.yakuman.map((y, i) => (
          <span key={`${y.name}-${i}`} className="score-chip yakuman">
            {y.name}
            {y.yakuman > 1 ? <b> ×{y.yakuman}</b> : null}
          </span>
        ))}
      </div>
    );
  }
  return (
    <div className="score-chips">
      {score.yaku.map((y, i) => (
        <span key={`${y.name}-${i}`} className={`score-chip ${y.name.includes('宝牌') ? 'dora' : ''}`}>
          {y.name}
          <b> +{y.han}</b>
        </span>
      ))}
    </div>
  );
}

function HandDisplay({ winner }: { winner: WinnerInfo }) {
  const winIndex = winner.winningTile ? winner.hand.lastIndexOf(winner.winningTile) : -1;
  const showKita = winner.kita.length > 0;
  return (
    <div className="result-hand">
      <div className="result-hand-tiles">
        {winner.hand.map((t, i) => (
          <Tile
            key={`${t}-${i}`}
            tile={t}
            size="md"
            className={i === winIndex ? 'winning-tile' : ''}
            highlighted={i === winIndex}
            title={i === winIndex ? `和了牌：${winner.winningTile}` : undefined}
          />
        ))}
        {winner.melds.map((m, mi) => (
          <div className={`meld result-meld meld-${m.type}`} key={`meld-${mi}`}>
            {m.tiles.map((t, ti) => (
              <Tile key={`${t}-${ti}`} tile={t} size="sm" className={t === m.calledTile && ti === 0 ? 'called' : ''} />
            ))}
            <span className="meld-tag">{m.type === 'ankan' ? '暗杠' : m.type === 'kakan' ? '加杠' : m.type === 'minkan' ? '明杠' : m.type === 'pon' ? '碰' : '吃'}</span>
          </div>
        ))}
        {showKita && (
          <div className="meld result-meld meld-kita">
            {winner.kita.map((t, ki) => (
              <Tile key={`kita-${ki}`} tile={t} size="sm" />
            ))}
            <span className="meld-tag">拔北</span>
          </div>
        )}
      </div>
    </div>
  );
}

function WinnerBlock({ game, winner, loserSeat }: { game: GamePush; winner: WinnerInfo; loserSeat: number | null }) {
  const score = winner.score;
  const isNagashi = winner.winningTile === '';
  const winLabel = isNagashi ? '流局满贯' : winner.tsumo ? '自摸' : '荣和';
  const viaLabel = isNagashi
    ? '流局满贯'
    : game.roundResult?.via === 'chankan'
      ? '抢杠'
      : game.roundResult?.via === 'robbing-kita'
        ? '抢北'
        : game.roundResult?.via === 'robbing-ankan'
        ? '抢暗杠'
        : game.roundResult?.via === 'gift'
          ? '礼尚往来'
          : game.roundResult?.via === 'return'
            ? '礼尚往来还牌'
            : game.roundResult?.via === 'absorb'
              ? '吸星大法'
              : '';
  const p = game.round?.players[winner.seat];
  const limitText = score.limitLabel;
  const summaryText =
    score.yakuman.length > 0
      ? `${limitText}`
      : `${score.han}番 ${score.fu}符${limitText ? ` · ${limitText}` : ''}`;

  return (
    <div className={`winner-card ${score.yakuman.length > 0 ? 'is-yakuman' : ''} ${isNagashi ? 'is-nagashi' : ''}`}>
      <div className="winner-head">
        <div className="winner-who">
          <span className={`wind-badge wind-${p?.wind ?? 0}`}>{windName(p?.wind ?? 0)}</span>
          <div>
            <div className="winner-name">
              {p?.name ?? `座位 ${winner.seat + 1}`}
              {winner.seat === game.mySeat && !game.spectator && <span className="badge teal">你</span>}
              <span className={`win-method ${winner.tsumo ? 'tsumo' : 'ron'}`}>{viaLabel || winLabel}</span>
            </div>
            <div className="winner-sub">
              {isNagashi ? (
                <>
                  荒牌流局 · 牌河全幺九且未被鸣牌
                  <span className="dot-sep">·</span>
                  本局按流局处理（庄家听牌连庄，本场 +1）
                </>
              ) : (
                <>
                  和了牌 {tileLabel(winner.winningTile)}
                  {loserSeat != null && (
                    <>
                      <span className="dot-sep">·</span>
                      放铳 {seatName(game, loserSeat)}
                    </>
                  )}
                </>
              )}
              {p && (
                <>
                  <span className="dot-sep">·</span>
                  {p.riichi ? (p.doubleRiichi ? '两立直' : '立直') : p.melds.length === 0 ? '门清' : '副露'}
                </>
              )}
            </div>
          </div>
        </div>
        <div className="winner-value">
          <div className="winner-points">
            {formatPoints(score.baseTotal)}
            <small>点</small>
          </div>
          <div className="winner-pay-label">
            {isNagashi ? `流局满贯 ${score.pointsLabel}` : winner.tsumo ? `自摸 ${score.pointsLabel}` : '荣和'}
            {score.honbaBonus > 0 ? ` · 含本场 +${formatPoints(score.honbaBonus)}` : ''}
          </div>
        </div>
      </div>

      <HandDisplay winner={winner} />

      <div className="winner-score-detail">
        <ScoreChips score={score} />
        <div className="score-summary-line">
          <span className="score-summary-main">{summaryText}</span>
          {score.skillNote && <span className="score-skill-note">{score.skillNote}</span>}
          {score.honbaBonus > 0 && <span>本场加成 +{formatPoints(score.honbaBonus)}</span>}
          <span>合计支付 {formatPoints(score.total)} 点</span>
        </div>
      </div>
    </div>
  );
}

function DrawBlock({ game, result }: { game: GamePush; result: RoundResultView }) {
  const rr = game.round!;
  if (result.revealed.length === 0) {
    return (
      <div className="abortive-box">
        <div className="abortive-mark">流</div>
        <strong>{result.message}</strong>
        <p>途中流局不公开手牌，本局不产生点数移动，庄家继续连庄。</p>
      </div>
    );
  }
  return (
    <div className="draw-reveal">
      {result.revealed.map((rev: RevealedHand) => {
        const p = rr.players[rev.seat];
        return (
          <div key={rev.seat} className={`reveal-row ${rev.tenpai ? 'tenpai' : 'noten'}`}>
            <div className="reveal-info">
              <span className={`wind-badge wind-${p.wind}`}>{windName(p.wind)}</span>
              <div className="reveal-who">
                <strong>
                  {p.name}
                  {rev.seat === game.mySeat && <span className="badge teal">你</span>}
                </strong>
                <small>{formatPoints(p.points)} 点</small>
              </div>
              <span className={`tenpai-badge ${rev.tenpai ? 'yes' : 'no'}`}>{rev.tenpai ? '听牌' : '不听'}</span>
              <div className="reveal-waits">{rev.tenpai ? `听 ${kindLabels(rev.waits)}` : '未听牌'}</div>
            </div>
            <div className="reveal-tiles">
              {rev.hand.map((t, i) => (
                <Tile key={`${t}-${i}`} tile={t} size="xs" />
              ))}
              {rev.melds.map((m, mi) => (
                <div className="meld result-meld mini" key={`rm-${mi}`}>
                  {m.tiles.map((t, ti) => (
                    <Tile key={`${t}-${ti}`} tile={t} size="xs" />
                  ))}
                </div>
              ))}
              {rev.kita.map((_, ki) => (
                <Tile key={`rk-${ki}`} tile="N" size="xs" />
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function FinalModal({
  game,
  final,
  room,
  busy,
  onLeave,
  onError,
}: {
  game: GamePush;
  final: FinalResultView;
  room: RoomView;
  busy: boolean;
  onLeave: () => void;
  onError: (message: string) => void;
}) {
  const [rematching, setRematching] = useState(false);
  const spectating = game.spectator;
  const isHost = !spectating && Boolean(room.players[room.mySeat]?.isHost);
  const top = final.standings[0];

  const rematch = async () => {
    if (rematching || busy) return;
    setRematching(true);
    const res = await emitAck('room:rematch', {});
    setRematching(false);
    if (!res.ok) onError(res.error ?? '再来一局失败');
  };

  return (
    <div className="result-backdrop">
      <div className="result-modal final-modal">
        <div className="result-hero">
          <div className="result-seal">终</div>
          <div className="result-title-wrap">
            <div className="panel-kicker">GAME SET · {final.finalRoundLabel}</div>
            <h2>对局结束</h2>
            <p>{final.reason}</p>
          </div>
          <div className="final-winner-crown">
            <small>一位</small>
            <strong>{top.name}</strong>
            <span>{formatPoints(top.points)} 点</span>
          </div>
        </div>

        <div className="standing-table">
          <div className="standing-row standing-head">
            <span>顺位</span>
            <span>玩家</span>
            <span>最终点数</span>
            <span>顺位马</span>
            <span>精算点</span>
          </div>
          {final.standings.map((s) => (
            <div key={s.seat} className={`standing-row rank-${s.rank} ${s.seat === game.mySeat ? 'is-me' : ''}`}>
              <span className="standing-rank">
                <b>{s.rank}</b>
                <small>位</small>
              </span>
              <span className="standing-name">
                {s.name}
                {!spectating && s.seat === game.mySeat && <span className="badge teal">你</span>}
                {s.isBot && <span className="badge slate">电脑</span>}
              </span>
              <span className="standing-points">{formatPoints(s.points)}</span>
              <span className={`standing-uma ${s.uma > 0 ? 'plus' : s.uma < 0 ? 'minus' : ''}`}>
                {s.uma > 0 ? '+' : ''}
                {s.uma}
              </span>
              <span className={`standing-final ${s.finalScore > 0 ? 'plus' : s.finalScore < 0 ? 'minus' : ''}`}>
                {formatScore(s.finalScore)}
              </span>
            </div>
          ))}
        </div>

        {final.sticksAwardedTo != null && (
          <p className="final-note">终局时桌面剩余立直棒由一位（{seatName(game, final.sticksAwardedTo)}）获得。</p>
        )}

        <div className="result-footer final-footer">
          {spectating ? (
            <>
              <div className="waiting-note">
                <span className="pulse-dot" />
                观战结束，感谢观看
              </div>
              <button type="button" className="secondary-btn big" onClick={onLeave}>
                退出观战
              </button>
            </>
          ) : isHost ? (
            <>
              <button type="button" className="primary-btn big" onClick={() => void rematch()} disabled={rematching || busy}>
                {rematching ? '正在开始…' : '再来一局'}
                <span className="btn-arrow">→</span>
              </button>
              <button type="button" className="secondary-btn big" onClick={onLeave}>
                返回大厅
              </button>
            </>
          ) : (
            <>
              <div className="waiting-note">
                <span className="pulse-dot" />
                等待房主开始下一场…
              </div>
              <button type="button" className="secondary-btn big" onClick={onLeave}>
                返回大厅
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export default function ResultModal({ game, room, busy, onAction, onLeave, onError }: ResultModalProps) {
  const seconds = useCountdown(game.finalResult ? null : game.advanceAt);
  const final = game.finalResult;
  const result = game.roundResult;
  const rr = game.round;

  if (final) {
    return <FinalModal game={game} final={final} room={room} busy={busy} onLeave={onLeave} onError={onError} />;
  }
  if (!result || !rr) return null;

  const isDraw = result.reason === 'draw';
  const isAbortive = result.reason === 'abortive';
  const isNagashi = result.reason === 'nagashi';
  const spectating = game.spectator;
  const isHost = !spectating && Boolean(room.players[room.mySeat]?.isHost);
  const seal = isAbortive || isDraw ? '流' : isNagashi ? '满' : '和';
  const kicker = isAbortive
    ? 'ABORTIVE DRAW'
    : isDraw
      ? 'EXHAUSTIVE DRAW'
      : isNagashi
        ? 'NAGASHI MANGAN'
        : 'AGARI';
  const title = isAbortive
    ? '途中流局'
    : isDraw
      ? '流局'
      : isNagashi
        ? result.winners.length > 1
          ? '多家流局满贯'
          : '流局满贯'
        : result.winners.length > 1
          ? '多家和了'
          : '和了';

  const myReady = game.readySeats.includes(game.mySeat);
  const humanPlayers = rr.players.filter((p) => !p.isBot);
  const readyHumans = humanPlayers.filter((p) => game.readySeats.includes(p.seat)).length;
  const next = result.next;

  return (
    <div className="result-backdrop">
      <div className={`result-modal result-${result.reason}`}>
        <div className="result-hero">
          <div className={`result-seal ${isDraw || isAbortive ? 'draw' : isNagashi ? 'nagashi' : ''}`}>{seal}</div>
          <div className="result-title-wrap">
            <div className="panel-kicker">
              {kicker} · {rr.roundLabel} · {result.honbaBefore}本场
            </div>
            <h2>{title}</h2>
            <p>{result.message}</p>
          </div>
          {result.sticksAwarded && (
            <div className="stick-award">
              <small>供托获得</small>
              <strong>{seatName(game, result.sticksAwarded.seat)}</strong>
              <span>+{formatPoints(result.sticksAwarded.amount)}</span>
            </div>
          )}
        </div>

        <div className="result-body">
          {result.winners.length > 0 && (
            <div className={`winner-grid ${result.winners.length > 1 ? 'multi' : ''}`}>
              {result.winners.map((w) => (
                <WinnerBlock key={w.seat} game={game} winner={w} loserSeat={result.loserSeat} />
              ))}
            </div>
          )}
          {(isDraw || isAbortive) && <DrawBlock game={game} result={result} />}

          <div className="delta-strip">
            <div className="delta-title">本局点数变化{result.sticksAwarded ? '（含供托）' : ''}</div>
            <div className="delta-items">
              {rr.players.map((p: ClientPlayerView) => (
                <div key={p.seat} className={`delta-item ${!spectating && p.seat === game.mySeat ? 'is-me' : ''}`}>
                  <span className={`wind-badge small wind-${p.wind}`}>{windName(p.wind)}</span>
                  <span className="delta-name">{p.name}</span>
                  <b className={result.delta[p.seat] > 0 ? 'plus' : result.delta[p.seat] < 0 ? 'minus' : ''}>
                    {deltaText(result.delta[p.seat] ?? 0)}
                  </b>
                  <small>{formatPoints(p.points)}</small>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="result-footer">
          <div className="result-next-info">
            {next ? (
              <>
                <span className="next-label">下一局</span>
                <strong>
                  {['东', '南', '西', '北'][next.roundWind] ?? '?'}
                  {next.handNumber}局
                </strong>
                <span>
                  庄家 {rr.players[next.dealer]?.name ?? `座位 ${next.dealer + 1}`} · {next.renchan ? '连庄' : '轮庄'} ·{' '}
                  {next.honba}本场
                </span>
              </>
            ) : (
              <span>终局结算中…</span>
            )}
          </div>
          {spectating ? (
            <div className="result-ready-area spectator-footer">
              <div className="ready-status">
                观战中{seconds > 0 ? ` · ${seconds} 秒后自动进入下一局` : ''} · 等待玩家继续
              </div>
              <button type="button" className="secondary-btn big" onClick={onLeave}>
                退出观战
              </button>
            </div>
          ) : (
            <div className="result-ready-area">
              <div className="ready-status">
                已准备 {readyHumans}/{humanPlayers.length}
                {humanPlayers.length > 1 && <span> · 全员点击后进入下一局</span>}
              </div>
              {myReady ? (
                <button type="button" className="secondary-btn big ready-waiting-btn" disabled>
                  {isHost && readyHumans >= humanPlayers.length
                    ? '正在进入下一局…'
                    : seconds > 0
                      ? `已准备 · ${seconds}s 后自动继续`
                      : '已准备，即将自动继续…'}
                </button>
              ) : (
                <button
                  type="button"
                  className="primary-btn big ready-next-btn"
                  onClick={() => onAction({ type: 'ready' })}
                  disabled={busy}
                >
                  <span>继续下一局</span>
                  {seconds > 0 && (
                    <span className="ready-countdown" aria-label={`${seconds} 秒后自动进入下一局`}>
                      {seconds}s
                    </span>
                  )}
                  <span className="btn-arrow">→</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
