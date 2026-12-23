import { useState } from 'react';
import type { RoomView } from '../types';
import { emitAck } from '../socket';
import { modeName, windName } from '../lib/tiles';

interface WaitingRoomProps {
  room: RoomView;
  connected: boolean;
  onError: (message: string) => void;
  onLeave: () => void;
  onOpenSkillGuide: () => void;
}

export default function WaitingRoom({ room, connected, onError, onLeave, onOpenSkillGuide }: WaitingRoomProps) {
  const [busy, setBusy] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [editingPw, setEditingPw] = useState(false);
  const [pwDraft, setPwDraft] = useState('');
  const [editingThink, setEditingThink] = useState(false);
  const [thinkBaseDraft, setThinkBaseDraft] = useState('');
  const [thinkExtraDraft, setThinkExtraDraft] = useState('');

  const n = room.rules.playerCount;
  const sanma = n === 3;
  const occupied = room.players.filter(Boolean).length;
  const spectating = room.mySeat < 0;
  const me = spectating ? null : room.players[room.mySeat];
  const isHost = !spectating && Boolean(me?.isHost);
  const showSkillsAtStart = room.rules.showSkillsAtStart !== false;

  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(room.id);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      onError(`复制失败，请手动记下房间号：${room.id}`);
    }
  };

  const addBot = async () => {
    if (busy) return;
    setBusy('bot');
    const res = await emitAck('room:addBot', { roomId: room.id });
    setBusy(null);
    if (!res.ok) onError(res.error ?? '添加电脑失败');
  };

  const removeBot = async (seat: number) => {
    if (busy) return;
    setBusy(`rm-${seat}`);
    const res = await emitAck('room:removeBot', { roomId: room.id, seat });
    setBusy(null);
    if (!res.ok) onError(res.error ?? '移除电脑失败');
  };

  const start = async () => {
    if (busy) return;
    setBusy('start');
    const res = await emitAck('room:start', { roomId: room.id });
    setBusy(null);
    if (!res.ok) onError(res.error ?? '开始对局失败');
  };

  const toggleSpectators = async () => {
    if (busy) return;
    setBusy('settings');
    const res = await emitAck('room:updateSettings', { roomId: room.id, allowSpectators: !room.allowSpectators });
    setBusy(null);
    if (!res.ok) onError(res.error ?? '修改观战设置失败');
  };

  const toggleShowSkills = async () => {
    if (busy) return;
    setBusy('settings');
    const res = await emitAck('room:updateSettings', {
      roomId: room.id,
      showSkillsAtStart: !showSkillsAtStart,
    });
    setBusy(null);
    if (!res.ok) onError(res.error ?? '修改技能显示设置失败');
  };

  const savePassword = async (clear: boolean) => {
    if (busy) return;
    const value = clear ? '' : pwDraft;
    if (!clear && (value.length < 4 || value.length > 32)) {
      onError('房间密码需为 4–32 位（清除密码请点击“清除密码”）');
      return;
    }
    setBusy('settings');
    const res = await emitAck('room:updateSettings', { roomId: room.id, password: value });
    setBusy(null);
    if (!res.ok) {
      onError(res.error ?? '修改房间密码失败');
      return;
    }
    setEditingPw(false);
    setPwDraft('');
  };

  const saveThink = async () => {
    if (busy) return;
    const base = Number(thinkBaseDraft);
    const extra = Number(thinkExtraDraft);
    if (!Number.isInteger(base) || base < 1 || base > 120) {
      onError('每回合基础思考时间需为 1–120 秒的整数');
      return;
    }
    if (!Number.isInteger(extra) || extra < 0 || extra > 300) {
      onError('每人全局额外思考时间需为 0–300 秒的整数');
      return;
    }
    setBusy('settings');
    const res = await emitAck('room:updateSettings', {
      roomId: room.id,
      thinkBaseSeconds: base,
      thinkExtraSeconds: extra,
    });
    setBusy(null);
    if (!res.ok) {
      onError(res.error ?? '修改思考时间失败');
      return;
    }
    setEditingThink(false);
  };

  const leave = async () => {
    if (busy) return;
    setBusy('leave');
    await emitAck('room:leave', {});
    setBusy(null);
    onLeave();
  };

  return (
    <div className="waiting-shell">
      <div className="bg-layer bg-seigaiha" aria-hidden="true" />
      <div className="bg-glow bg-glow-a" aria-hidden="true" />
      <div className="bg-glow bg-glow-b" aria-hidden="true" />

      <header className="lobby-topbar">
        <div className="brand">
          <div className="brand-mark">雀</div>
          <div className="brand-text">
            <div className="brand-title">雀魂演武场</div>
            <div className="brand-sub">ROOM LOBBY</div>
          </div>
        </div>
        <div className="topbar-right">
          <button type="button" className="ghost-btn small" onClick={onOpenSkillGuide}>
            技能说明
          </button>
          <span className={`conn-pill ${connected ? 'online' : 'offline'}`}>
            <span className="conn-dot" />
            {connected ? '服务器已连接' : '连接已断开，正在重连…'}
          </span>
        </div>
      </header>

      <main className="waiting-main">
        <section className="waiting-head">
          <div className="waiting-title">
            <div className="eyebrow">
              <span className="eyebrow-line" />
              {modeName(room.rules)} · {room.rules.skillMode ? '技能模式' : '段位场'}
            </div>
            <h1>
              等待入座
              <span className="gold-text">。</span>
            </h1>
            <p>把房间号告诉好友，对方在大厅输入房间号即可加入；你也可以先添加电脑，或直接开始由电脑补齐空位。</p>
          </div>
          <div className="room-code-card">
            <div className="room-code-label">房间号 · ROOM CODE</div>
            <div className="room-code-big">{room.id}</div>
            <button type="button" className="secondary-btn" onClick={() => void copyCode()}>
              {copied ? '已复制房间号' : '复制房间号'}
            </button>
            <div className="room-code-badges">
              <span className={room.hasPassword ? 'has-lock' : ''}>{room.hasPassword ? '已设置密码' : '无密码'}</span>
              <span>{room.allowSpectators ? `允许观战${room.spectatorCount > 0 ? ` · ${room.spectatorCount} 人` : ''}` : '禁止观战'}</span>
              <span>{room.thinkBaseSeconds}s+{room.thinkExtraSeconds}s</span>
              {room.rules.skillMode && (
                <span>技能 · 随机不重复 · {showSkillsAtStart ? '开局显示' : '发动后显示'}</span>
              )}
            </div>
          </div>
        </section>

        <section className="waiting-grid">
          <div className="panel seats-panel">
            <div className="panel-head">
              <div>
                <div className="panel-kicker">SEATS</div>
                <h2>
                  入座情况 <span className="count-badge">{occupied} / {n}</span>
                </h2>
              </div>
              <span className="status-pill">
                <span className="pulse-dot" />
                {occupied >= n ? '全员到齐' : '等待入座'}
              </span>
            </div>

            <div className={`seats-grid seats-${n}`}>
              {room.players.map((p, seat) => (
                <div
                  key={seat}
                  className={`seat-card wind-${seat} ${p ? 'occupied' : 'empty'} ${seat === room.mySeat ? 'is-me' : ''}`}
                >
                  <div className="seat-wind">
                    <span>{windName(seat)}</span>
                    <small>{seat === 0 ? '起家' : '座位'}</small>
                  </div>
                  {p ? (
                    <div className="seat-body">
                      <div className="seat-name-line">
                        <strong className="seat-name">{p.name}</strong>
                        {p.isHost && <span className="badge gold">房主</span>}
                        {seat === room.mySeat && <span className="badge teal">你</span>}
                        {p.isBot && <span className="badge slate">电脑</span>}
                      </div>
                      <div className="seat-status-line">
                        <span className={`status-dot ${p.connected || p.isBot ? 'ok' : 'off'}`} />
                        {p.isBot ? '自动出牌中' : p.connected ? '已入座' : '暂时离线'}
                      </div>
                    </div>
                  ) : (
                    <div className="seat-body empty-body">
                      <strong>空位</strong>
                      <span>等待玩家加入 · 开始后电脑补齐</span>
                    </div>
                  )}
                  {p && p.isBot && isHost && (
                    <button
                      type="button"
                      className="seat-remove"
                      onClick={() => void removeBot(seat)}
                      disabled={busy !== null}
                      title="移除这名电脑玩家"
                    >
                      移除
                    </button>
                  )}
                  <div className="seat-watermark" aria-hidden="true">
                    {windName(seat)}
                  </div>
                </div>
              ))}
            </div>

            <div className="room-settings-card">
              <div className="room-settings-head">
                <div>
                  <strong>房间设置</strong>
                  <small>{isHost ? '房主可调整观战与密码，观众在房间被关闭观战时会立即退出' : '仅房主可调整；你可以把房间号与密码发给好友或观战者'}</small>
                </div>
                <span className="settings-role-pill">{isHost ? '房主控制' : '只读'}</span>
              </div>
              <div className="room-settings-grid">
                <div className="setting-item">
                  <div className="setting-copy">
                    <span>观战</span>
                    <b>{room.allowSpectators ? '允许观战' : '禁止观战'}</b>
                    <small>
                      {room.allowSpectators
                        ? room.spectators.length > 0
                          ? `观战席：${room.spectators.map((s) => s.name).join('、')}`
                          : '当前暂无观战者'
                        : '观战者不可加入'}
                    </small>
                  </div>
                  {isHost && (
                    <button
                      type="button"
                      className={`setting-toggle ${room.allowSpectators ? 'on' : ''}`}
                      onClick={() => void toggleSpectators()}
                      disabled={busy !== null}
                    >
                      {room.allowSpectators ? '关闭观战' : '开启观战'}
                    </button>
                  )}
                </div>
                {room.rules.skillMode && (
                  <div className="setting-item">
                    <div className="setting-copy">
                      <span>技能显示</span>
                      <b>{showSkillsAtStart ? '开局显示全部技能' : '开局隐藏 · 发动后显示'}</b>
                      <small>
                        {showSkillsAtStart
                          ? '开局即可在每名玩家旁看到本局随机抽取的技能。'
                          : '开局不显示技能；任意玩家发动技能时，牌桌中央播放技能名动画并在该玩家旁显示。'}
                      </small>
                    </div>
                    {isHost && (
                      <button
                        type="button"
                        className={`setting-toggle ${showSkillsAtStart ? 'on' : ''}`}
                        onClick={() => void toggleShowSkills()}
                        disabled={busy !== null}
                      >
                        {showSkillsAtStart ? '设为开局隐藏' : '设为开局显示'}
                      </button>
                    )}
                  </div>
                )}
                <div className="setting-item">
                  <div className="setting-copy">
                    <span>房间密码</span>
                    <b>{room.hasPassword ? '已设置密码' : '未设置密码'}</b>
                    <small>{room.hasPassword ? '好友需输入密码加入或观战；不会被一键加入匹配' : '任何玩家可通过房间号或一键加入进入'}</small>
                  </div>
                  {isHost && !editingPw && (
                    <div className="setting-actions">
                      <button
                        type="button"
                        className="secondary-btn"
                        onClick={() => {
                          setEditingPw(true);
                          setPwDraft('');
                        }}
                        disabled={busy !== null}
                      >
                        {room.hasPassword ? '修改密码' : '设置密码'}
                      </button>
                      {room.hasPassword && (
                        <button
                          type="button"
                          className="ghost-btn danger"
                          onClick={() => void savePassword(true)}
                          disabled={busy !== null}
                        >
                          清除密码
                        </button>
                      )}
                    </div>
                  )}
                </div>
                <div className="setting-item span-2">
                  <div className="setting-copy">
                    <span>思考时间</span>
                    <b>
                      每回合基础 {room.thinkBaseSeconds}s + 每人全局额外 {room.thinkExtraSeconds}s
                    </b>
                    <small>
                      仅当房间内有至少 2 名人类玩家时生效。每回合先用基础时间；用完后自动消耗个人额外时间池；额外时间也耗尽时自动摸切。
                    </small>
                  </div>
                  {isHost && !editingThink && (
                    <button
                      type="button"
                      className="secondary-btn"
                      onClick={() => {
                        setEditingThink(true);
                        setThinkBaseDraft(String(room.thinkBaseSeconds));
                        setThinkExtraDraft(String(room.thinkExtraSeconds));
                      }}
                      disabled={busy !== null}
                    >
                      修改
                    </button>
                  )}
                </div>
              </div>
              {isHost && editingThink && (
                <div className="password-edit-row think-edit-row">
                  <label className="think-edit-field">
                    <span>每回合基础（秒）</span>
                    <input
                      className="text-input"
                      type="number"
                      min={1}
                      max={120}
                      step={1}
                      value={thinkBaseDraft}
                      onChange={(e) => setThinkBaseDraft(e.target.value)}
                      disabled={busy !== null}
                      autoFocus
                    />
                  </label>
                  <label className="think-edit-field">
                    <span>每人全局额外（秒）</span>
                    <input
                      className="text-input"
                      type="number"
                      min={0}
                      max={300}
                      step={1}
                      value={thinkExtraDraft}
                      onChange={(e) => setThinkExtraDraft(e.target.value)}
                      disabled={busy !== null}
                    />
                  </label>
                  <button type="button" className="primary-btn" onClick={() => void saveThink()} disabled={busy !== null}>
                    保存时间
                  </button>
                  <button
                    type="button"
                    className="ghost-btn"
                    onClick={() => setEditingThink(false)}
                    disabled={busy !== null}
                  >
                    取消
                  </button>
                </div>
              )}
              {isHost && editingPw && (
                <div className="password-edit-row">
                  <input
                    className="text-input"
                    type="password"
                    value={pwDraft}
                    maxLength={32}
                    onChange={(e) => setPwDraft(e.target.value)}
                    placeholder="输入新的房间密码（4–32 位）"
                    disabled={busy !== null}
                    autoFocus
                  />
                  <button type="button" className="primary-btn" onClick={() => void savePassword(false)} disabled={busy !== null}>
                    保存密码
                  </button>
                  <button
                    type="button"
                    className="ghost-btn"
                    onClick={() => {
                      setEditingPw(false);
                      setPwDraft('');
                    }}
                    disabled={busy !== null}
                  >
                    取消
                  </button>
                </div>
              )}
            </div>

            <div className="waiting-actions">
              {isHost ? (
                <>
                  <button
                    type="button"
                    className="secondary-btn big"
                    onClick={() => void addBot()}
                    disabled={occupied >= n || busy !== null}
                  >
                    {busy === 'bot' ? '添加中…' : '添加电脑'}
                  </button>
                  <button
                    type="button"
                    className="primary-btn big start-btn"
                    onClick={() => void start()}
                    disabled={!connected || busy !== null}
                  >
                    {busy === 'start' ? '正在开局…' : occupied < n ? `补齐电脑并开始（${n - occupied} 空位）` : '开始对局'}
                    <span className="btn-arrow">→</span>
                  </button>
                </>
              ) : (
                <div className="waiting-note">
                  <span className="pulse-dot" />
                  {spectating ? '已进入观战，等待房主开始对局…' : '等待房主开始对局…'}
                </div>
              )}
              <button type="button" className="ghost-btn danger" onClick={() => void leave()} disabled={busy !== null}>
                {spectating ? '退出观战' : '离开房间'}
              </button>
            </div>
            {isHost && occupied < n && (
              <p className="waiting-hint">
                还有 {n - occupied} 个空位。可以继续等待好友加入，或现在开始并自动由电脑补齐。
              </p>
            )}
            {!isHost && !spectating && (
              <p className="waiting-hint">你已入座，房主开始后会自动进入对局界面，请保持页面打开。</p>
            )}
            {spectating && (
              <p className="waiting-hint">你正在观战：房主开始后会自动进入观战牌桌，观战者无法操作牌局，也不可见玩家手牌。</p>
            )}
          </div>

          <aside className="panel waiting-rules">
            <div className="panel-head">
              <div>
                <div className="panel-kicker">RULESET</div>
                <h2>本桌规则</h2>
              </div>
              <div className="panel-seal">{sanma ? '三麻' : '四麻'}</div>
            </div>
            <div className="rule-list">
              <div className="rule-row">
                <span>对局人数</span>
                <b>{n} 人 · {room.rules.length === 'east' ? '东风战' : '半庄战'}</b>
              </div>
              <div className="rule-row">
                <span>起始点数</span>
                <b>{sanma ? '35,000' : '25,000'} 点</b>
              </div>
              <div className="rule-row">
                <span>返点 / 一位必要</span>
                <b>{sanma ? '40,000' : '30,000'} 点</b>
              </div>
              <div className="rule-row">
                <span>顺位马</span>
                <b>{sanma ? '+15 / 0 / -15' : '+15 / +5 / -5 / -15'}</b>
              </div>
              <div className="rule-row">
                <span>赤宝牌</span>
                <b>{sanma ? '红 5筒 · 红 5索 各 1 枚' : '红 5万 · 红 5筒 · 红 5索 各 1 枚'}</b>
              </div>
              <div className="rule-row">
                <span>不听罚符 / 本场</span>
                <b>{sanma ? '2,000 点 / 200 点' : '3,000 点 / 300 点'}</b>
              </div>
              <div className="rule-row">
                <span>途中流局</span>
                <b>{sanma ? '九种九牌 · 四杠散了（连庄）' : '九种九牌 · 四风连打 · 四家立直 · 四杠散了（连庄）'}</b>
              </div>
              <div className="rule-row">
                <span>结束条件</span>
                <b>击飞 · 和了止 · 南入 / 西入 · 加时上限</b>
              </div>
            </div>

            <div className="seat-order-card">
              <div className="seat-order-title">座位与出牌顺序</div>
              <div className="seat-order-flow">
                {(sanma ? ['东', '南', '西'] : ['东', '南', '西', '北']).map((w, i, arr) => (
                  <span key={w} className="flow-item">
                    <b className={`wind-chip wind-${i}`}>{w}</b>
                    {i < arr.length - 1 && <i>→</i>}
                  </span>
                ))}
                <span className="flow-loop">循环</span>
              </div>
              <p>开局后庄家为东家，按东 → 南 → 西{sanma ? '' : ' → 北'}的顺序摸牌、出牌。</p>
            </div>

            {sanma && (
              <div className="sanma-note">
                <strong>三人麻将特别规则</strong>
                <p>不使用 2万–8万；不可吃；北风可拔北（每枚 1 番 + 岭上牌），可被抢北；自摸时采用自摸损支付；岭上牌共 8 枚。</p>
              </div>
            )}
          </aside>
        </section>
      </main>
    </div>
  );
}
