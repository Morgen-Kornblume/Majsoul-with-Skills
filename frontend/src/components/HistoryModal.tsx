import { useCallback, useEffect, useState } from 'react';
import type { AuthUser, MatchDetail, MatchEventView, MatchSummary, RoundResultView, WinnerInfo } from '../types';
import { apiRequest } from '../socket';
import { formatPoints, formatScore, modeShort, roundLabel, tileLabel, windName } from '../lib/tiles';
import Tile from './Tile';
import ReplayModal from './ReplayModal';

interface HistoryModalProps {
  token: string;
  user: AuthUser;
  onClose: () => void;
  onError: (message: string) => void;
}

function fmtTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('zh-CN', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

const EVENT_LABELS: Record<string, string> = {
  matchStart: '开局',
  handStart: '新局',
  discard: '出牌',
  call: '鸣牌',
  pass: '跳过',
  tsumo: '自摸',
  ankan: '暗杠',
  kakan: '加杠',
  kita: '拔北',
  kyushu: '九种九牌',
  ready: '准备',
  roundEnd: '本局结束',
  matchEnd: '终局',
};

function eventLabel(type: string): string {
  return EVENT_LABELS[type] ?? type;
}

function playerName(detail: MatchDetail, seat: number | null | undefined, fallback = '—'): string {
  if (seat == null) return fallback;
  return detail.players.find((p) => p.seat === seat)?.name ?? fallback;
}

function WinnerLine({ detail, winner, via }: { detail: MatchDetail; winner: WinnerInfo; via?: RoundResultView['via'] }) {
  const score = winner.score;
  const method =
    winner.winningTile === ''
      ? '流局满贯'
      : via === 'chankan'
        ? '抢杠'
        : via === 'robbing-kita'
          ? '抢北'
          : via === 'robbing-ankan'
            ? '抢暗杠'
            : winner.tsumo
              ? '自摸'
              : '荣和';
  const winIndex = winner.winningTile ? winner.hand.lastIndexOf(winner.winningTile) : -1;
  return (
    <div className="history-winner">
      <div className="history-winner-head">
        <div className="history-winner-name">
          <strong>{playerName(detail, winner.seat)}</strong>
          <span className={`win-method ${winner.tsumo ? 'tsumo' : 'ron'}`}>{method}</span>
          {winner.from != null && <span className="history-winner-from">放铳 {playerName(detail, winner.from)}</span>}
          {winner.winningTile && <span className="history-winner-from">和了牌 {tileLabel(winner.winningTile)}</span>}
        </div>
        <div className="history-winner-pts">
          {formatPoints(score.total)} <small>点</small>
        </div>
      </div>
      <div className="history-hand">
        {winner.hand.map((t, i) => (
          <Tile key={`${t}-${i}`} tile={t} size="xs" className={i === winIndex ? 'winning-tile' : ''} />
        ))}
        {winner.melds.map((m, mi) => (
          <div className="meld result-meld mini" key={`hm-${mi}`}>
            {m.tiles.map((t, ti) => (
              <Tile key={`${t}-${ti}`} tile={t} size="xs" />
            ))}
          </div>
        ))}
        {winner.kita.map((_, ki) => (
          <Tile key={`hk-${ki}`} tile="N" size="xs" />
        ))}
      </div>
      <div className="history-yaku">
        {score.yakuman.length > 0
          ? score.yakuman.map((y, i) => (
              <span key={i} className="score-chip yakuman">
                {y.name}
                {y.yakuman > 1 ? ` ×${y.yakuman}` : ''}
              </span>
            ))
          : score.yaku.map((y, i) => (
              <span key={i} className="score-chip">
                {y.name} <b>+{y.han}</b>
              </span>
            ))}
        <span className="history-score-line">
          {score.yakuman.length > 0
            ? `${score.limitLabel}`
            : `${score.han}番 ${score.fu}符${score.limitLabel ? ` · ${score.limitLabel}` : ''}`}
          {' · '}
          {score.pointsLabel}
        </span>
        {score.skillNote && <span className="history-skill-note">{score.skillNote}</span>}
      </div>
    </div>
  );
}

function RoundBlock({ detail, event, index }: { detail: MatchDetail; event: MatchEventView; index: number }) {
  const result = event.payload as RoundResultView | undefined;
  if (!result) return null;
  const label = event.roundWind != null && event.handNumber != null ? roundLabel(event.roundWind, event.handNumber) : `第 ${index} 局`;
  return (
    <div className="history-round">
      <div className="history-round-head">
        <div>
          <span className="history-round-label">{label}</span>
          <small>{event.honba ?? 0} 本场</small>
        </div>
        <span className={`history-round-kind kind-${result.reason}`}>
          {result.reason === 'tsumo'
            ? '自摸和了'
            : result.reason === 'ron'
              ? '荣和'
              : result.reason === 'nagashi'
                ? '流局满贯'
                : result.reason === 'abortive'
                  ? '途中流局'
                  : '荒牌流局'}
        </span>
      </div>
      <p className="history-round-msg">{result.message}</p>
      {result.winners.map((w, i) => (
        <WinnerLine key={i} detail={detail} winner={w} via={result.via} />
      ))}
      {result.reason === 'draw' && (
        <div className="history-tenpai-line">
          听牌：{result.tenpaiSeats.map((s) => playerName(detail, s)).join('、') || '无'}　不听：
          {result.notenSeats.map((s) => playerName(detail, s)).join('、') || '无'}
        </div>
      )}
      <div className="history-delta">
        {detail.players.map((p) => {
          const d = result.delta[p.seat] ?? 0;
          return (
            <span key={p.seat} className={d > 0 ? 'plus' : d < 0 ? 'minus' : ''}>
              {p.name} {d === 0 ? '±0' : `${d > 0 ? '+' : '-'}${formatPoints(Math.abs(d))}`}
            </span>
          );
        })}
      </div>
    </div>
  );
}

export default function HistoryModal({ token, user, onClose, onError }: HistoryModalProps) {
  const isAdmin = user.role === 'admin';
  const [scope, setScope] = useState<'me' | 'all'>('me');
  const [matches, setMatches] = useState<MatchSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [detail, setDetail] = useState<MatchDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [eventsOpen, setEventsOpen] = useState(false);
  const [replayMatchId, setReplayMatchId] = useState<number | null>(null);

  const loadList = useCallback(async () => {
    setLoading(true);
    const res = await apiRequest<{ matches: MatchSummary[]; total: number }>(
      `/api/matches?scope=${scope === 'all' ? 'all' : 'me'}&limit=50`,
      { token },
    );
    setLoading(false);
    if (!res.ok) {
      onError(res.error ?? '加载牌谱失败');
      return;
    }
    setMatches(res.matches ?? []);
    setTotal(res.total ?? 0);
  }, [scope, token, onError]);

  useEffect(() => {
    if (!detail) void loadList();
  }, [detail, loadList]);

  const openDetail = async (id: number) => {
    setDetailLoading(true);
    const res = await apiRequest<{ match: MatchDetail }>(`/api/matches/${id}`, { token });
    setDetailLoading(false);
    if (!res.ok || !res.match) {
      onError(res.error ?? '加载牌谱详情失败');
      return;
    }
    setEventsOpen(false);
    setDetail(res.match);
  };

  return (
    <>
    <div className="modal-backdrop" onClick={onClose}>
      <div className="account-modal history-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div>
            <div className="panel-kicker">{detail ? `MATCH #${detail.id}` : 'MATCH HISTORY'}</div>
            <h2>{detail ? `${modeShort(detail.rules)}${detail.rules.skillMode ? ' · 技能模式' : ''} · ${detail.finalRoundLabel}` : '牌谱记录'}</h2>
          </div>
          <div className="history-head-actions">
            {detail ? (
              <>
                {detail.hasReplay && (
                  <button type="button" className="primary-btn" onClick={() => setReplayMatchId(detail.id)}>
                    观看回放
                  </button>
                )}
                <button type="button" className="secondary-btn" onClick={() => setDetail(null)}>
                  ← 返回列表
                </button>
              </>
            ) : (
              <>
                {isAdmin && (
                  <div className="segmented compact history-scope">
                    <button type="button" className={scope === 'me' ? 'active' : ''} onClick={() => setScope('me')}>
                      <strong>我的牌谱</strong>
                    </button>
                    <button type="button" className={scope === 'all' ? 'active' : ''} onClick={() => setScope('all')}>
                      <strong>全部牌谱</strong>
                    </button>
                  </div>
                )}
                <button type="button" className="ghost-btn small" onClick={() => void loadList()} disabled={loading}>
                  {loading ? '加载中…' : '刷新'}
                </button>
              </>
            )}
            <button type="button" className="icon-close" onClick={onClose} aria-label="关闭">
              ×
            </button>
          </div>
        </div>

        {detailLoading && (
          <div className="history-loading">
            <div className="spinner" />
            <span>正在读取牌谱…</span>
          </div>
        )}

        {!detail && !detailLoading && (
          <>
            <div className="history-meta-line">
              {isAdmin && scope === 'all' ? '全部玩家的对局牌谱' : '你参与的对局牌谱'} · 共 {total} 场
            </div>
            {matches.length === 0 ? (
              <div className="empty-rooms history-empty">
                <div className="empty-mark">谱</div>
                <strong>还没有牌谱记录</strong>
                <p>完成一整场东风战或半庄战后，牌谱会自动保存到数据库，并出现在这里。</p>
              </div>
            ) : (
              <div className="history-list">
                {matches.map((m) => (
                  <div key={m.id} className="history-row">
                    <div className="history-row-main">
                      <div className="history-row-title">
                        <span className="room-mode-text">{modeShort(m.rules)}</span>
                        {m.rules.skillMode && <span className="badge gold">技能模式</span>}
                        <span className="room-code">{m.roomCode}</span>
                        <span className="history-time">{fmtTime(m.endedAt)}</span>
                        {m.myResult && (
                          <span className={`history-rank rank-${m.myResult.rank}`}>
                            我的顺位 第 {m.myResult.rank} 位
                          </span>
                        )}
                      </div>
                      <div className="history-row-players">
                        {m.players.map((p) => (
                          <span key={p.seat} className={p.isYou ? 'is-you' : ''}>
                            {p.rank}. {p.name}
                            {p.isYou ? '（你）' : ''} · {formatPoints(p.points)} · {formatScore(p.finalScore)}
                          </span>
                        ))}
                      </div>
                      <div className="history-row-sub">
                        {m.finalRoundLabel} · {m.endReason} · 共 {m.roundsPlayed} 局 · {m.eventCount} 条记录
                      </div>
                    </div>
                    <div className="history-row-side">
                      {m.myResult && (
                        <div className="history-my-result">
                          <strong className={m.myResult.finalScore >= 0 ? 'plus' : 'minus'}>
                            {formatScore(m.myResult.finalScore)}
                          </strong>
                          <small>精算点</small>
                        </div>
                      )}
                      <div className="history-row-buttons">
                        {m.hasReplay && (
                          <button type="button" className="primary-btn" onClick={() => setReplayMatchId(m.id)}>
                            观看回放
                          </button>
                        )}
                        <button
                          type="button"
                          className={m.hasReplay ? 'secondary-btn' : 'primary-btn'}
                          onClick={() => void openDetail(m.id)}
                        >
                          查看牌谱
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </>
        )}

        {detail && !detailLoading && (
          <div className="history-detail">
            <div className="history-detail-summary">
              <div className="history-summary-block">
                <small>房间</small>
                <b>{detail.roomCode}</b>
              </div>
              <div className="history-summary-block">
                <small>时间</small>
                <b>{fmtTime(detail.startedAt)}</b>
              </div>
              <div className="history-summary-block">
                <small>终局</small>
                <b>{detail.finalRoundLabel} · {detail.endReason}</b>
              </div>
              <div className="history-summary-block">
                <small>记录</small>
                <b>{detail.roundsPlayed} 局 · {detail.eventCount} 条事件</b>
              </div>
            </div>

            <div className="standing-table history-standings">
              <div className="standing-row standing-head">
                <span>顺位</span>
                <span>玩家</span>
                <span>最终点数</span>
                <span>顺位马</span>
                <span>精算点</span>
              </div>
              {detail.players.map((p) => (
                <div key={p.seat} className={`standing-row rank-${p.rank} ${p.isYou ? 'is-me' : ''}`}>
                  <span className="standing-rank">
                    <b>{p.rank}</b>
                    <small>位</small>
                  </span>
                  <span className="standing-name">
                    {p.name}
                    {p.isYou && <span className="badge teal">你</span>}
                    {p.isBot && <span className="badge slate">电脑</span>}
                  </span>
                  <span className="standing-points">{formatPoints(p.points)}</span>
                  <span className={`standing-uma ${p.uma > 0 ? 'plus' : p.uma < 0 ? 'minus' : ''}`}>
                    {p.uma > 0 ? '+' : ''}
                    {p.uma}
                  </span>
                  <span className={`standing-final ${p.finalScore > 0 ? 'plus' : p.finalScore < 0 ? 'minus' : ''}`}>
                    {formatScore(p.finalScore)}
                  </span>
                </div>
              ))}
            </div>

            <div className="history-section-title">
              <span>各局结果</span>
              <small>{detail.players.map((p) => `${p.seat}:${windName(p.seat)}`).join(' ')}（按座位顺序）</small>
            </div>
            <div className="history-rounds">
              {detail.events
                .filter((e) => e.type === 'roundEnd')
                .map((e, i) => (
                  <RoundBlock key={e.seq} detail={detail} event={e} index={i + 1} />
                ))}
            </div>

            <div className="history-section-title history-events-toggle">
              <span>完整行动日志（{detail.events.length} 条）</span>
              <button type="button" className="ghost-btn small" onClick={() => setEventsOpen((v) => !v)}>
                {eventsOpen ? '收起日志' : '展开日志'}
              </button>
            </div>
            {eventsOpen && (
              <div className="history-event-list">
                {detail.events.map((e) => (
                  <div key={e.seq} className={`history-event-line ev-${e.type}`}>
                    <span className="history-event-seq">#{e.seq}</span>
                    <span className="history-event-type">{eventLabel(e.type)}</span>
                    <span className="history-event-context">
                      {e.roundWind != null && e.handNumber != null ? roundLabel(e.roundWind, e.handNumber) : '—'}
                      {e.honba ? ` ${e.honba}本场` : ''}
                    </span>
                    <span className="history-event-summary">{e.summary}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
    {replayMatchId != null && (
      <ReplayModal
        matchId={replayMatchId}
        token={token}
        onClose={() => setReplayMatchId(null)}
        onError={onError}
      />
    )}
    </>
  );
}
