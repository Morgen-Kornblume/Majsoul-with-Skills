import { useCallback, useEffect, useState } from 'react';
import type { AuthUser, BehaviorLogView } from '../types';
import { apiRequest } from '../socket';

interface LogsModalProps {
  token: string;
  user: AuthUser;
  onClose: () => void;
  onError: (message: string) => void;
}

const ACTION_OPTIONS: { value: string; label: string }[] = [
  { value: '', label: '全部行为' },
  { value: 'login_', label: '登录相关（login_*）' },
  { value: 'login_success', label: '登录成功' },
  { value: 'login_failed', label: '登录失败' },
  { value: 'register', label: '注册账号' },
  { value: 'guest_login', label: '游客登录' },
  { value: 'logout', label: '退出登录' },
  { value: 'room_create', label: '创建房间' },
  { value: 'room_quick', label: '快速开始 / 一键加入' },
  { value: 'room_join', label: '加入房间' },
  { value: 'room_start', label: '开始对局' },
  { value: 'room_leave', label: '离开房间' },
  { value: 'spectator_', label: '观战相关（spectator_*）' },
  { value: 'room_settings_updated', label: '房间设置变更' },
  { value: 'game_', label: '牌局操作（game_*）' },
  { value: 'turn_timeout', label: '思考超时自动操作' },
  { value: 'match_finished', label: '完成对局' },
  { value: 'replay_viewed', label: '查看牌谱' },
];

function fmtTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('zh-CN', { hour12: false });
}

function actionClass(action: string): string {
  if (action.startsWith('game_')) return 'game';
  if (action.startsWith('room_') || action.startsWith('spectator_')) return 'room';
  if (action.startsWith('match_') || action === 'replay_viewed') return 'match';
  return 'auth';
}

export default function LogsModal({ token, user, onClose, onError }: LogsModalProps) {
  const isAdmin = user.role === 'admin';
  const [scope, setScope] = useState<'all' | 'self'>(isAdmin ? 'all' : 'self');
  const [draftAction, setDraftAction] = useState('');
  const [draftUsername, setDraftUsername] = useState('');
  const [appliedAction, setAppliedAction] = useState('');
  const [appliedUsername, setAppliedUsername] = useState('');
  const [logs, setLogs] = useState<BehaviorLogView[]>([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(false);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const limit = 80;

  const load = useCallback(async () => {
    setLoading(true);
    const params = new URLSearchParams();
    if (isAdmin) params.set('scope', scope === 'all' ? 'all' : 'self');
    if (appliedAction) params.set('action', appliedAction);
    if (isAdmin && appliedUsername.trim()) params.set('username', appliedUsername.trim());
    params.set('limit', String(limit));
    params.set('offset', String(offset));
    const res = await apiRequest<{ logs: BehaviorLogView[]; total: number }>(`/api/logs?${params.toString()}`, { token });
    setLoading(false);
    if (!res.ok) {
      onError(res.error ?? '加载行为日志失败');
      return;
    }
    setLogs(res.logs ?? []);
    setTotal(res.total ?? 0);
  }, [isAdmin, scope, appliedAction, appliedUsername, offset, token, onError]);

  useEffect(() => {
    void load();
  }, [load]);

  const applyFilters = () => {
    setOffset(0);
    setAppliedAction(draftAction);
    setAppliedUsername(draftUsername);
  };

  const resetFilters = () => {
    setDraftAction('');
    setDraftUsername('');
    setAppliedAction('');
    setAppliedUsername('');
    setOffset(0);
  };

  const page = Math.floor(offset / limit) + 1;
  const pages = Math.max(1, Math.ceil(total / limit));

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="account-modal logs-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div>
            <div className="panel-kicker">BEHAVIOR AUDIT</div>
            <h2>用户行为日志</h2>
          </div>
          <div className="history-head-actions">
            {isAdmin && (
              <div className="segmented compact history-scope">
                <button
                  type="button"
                  className={scope === 'all' ? 'active' : ''}
                  onClick={() => {
                    setScope('all');
                    setOffset(0);
                  }}
                >
                  <strong>全部用户</strong>
                </button>
                <button
                  type="button"
                  className={scope === 'self' ? 'active' : ''}
                  onClick={() => {
                    setScope('self');
                    setOffset(0);
                  }}
                >
                  <strong>仅自己</strong>
                </button>
              </div>
            )}
            <button type="button" className="icon-close" onClick={onClose} aria-label="关闭">
              ×
            </button>
          </div>
        </div>

        <div className="logs-toolbar">
          <label className="logs-filter">
            <span>行为类型</span>
            <select value={draftAction} onChange={(e) => setDraftAction(e.target.value)} disabled={loading}>
              {ACTION_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
          {isAdmin && scope === 'all' && (
            <label className="logs-filter">
              <span>用户名包含</span>
              <input
                className="text-input small-input"
                value={draftUsername}
                onChange={(e) => setDraftUsername(e.target.value)}
                placeholder="如 alice"
                maxLength={32}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') applyFilters();
                }}
              />
            </label>
          )}
          <button type="button" className="primary-btn" onClick={applyFilters} disabled={loading}>
            查询
          </button>
          <button type="button" className="ghost-btn" onClick={resetFilters} disabled={loading}>
            重置
          </button>
          <button type="button" className="ghost-btn" onClick={() => void load()} disabled={loading}>
            {loading ? '加载中…' : '刷新'}
          </button>
        </div>

        <div className="logs-meta">
          <span>
            {isAdmin && scope === 'all' ? '全部用户' : '仅本人'} · 共 {total} 条 · 第 {page}/{pages} 页
          </span>
          <span>点击任意一行可展开完整详情</span>
        </div>

        <div className="logs-list">
          {logs.length === 0 && !loading ? (
            <div className="empty-rooms logs-empty">
              <div className="empty-mark">志</div>
              <strong>没有匹配的行为日志</strong>
              <p>尝试调整行为类型或用户名筛选条件。</p>
            </div>
          ) : (
            logs.map((log) => {
              const open = expandedId === log.id;
              return (
                <div key={log.id} className={`log-row ${open ? 'open' : ''}`}>
                  <button type="button" className="log-row-main" onClick={() => setExpandedId(open ? null : log.id)}>
                    <span className="log-time">{fmtTime(log.createdAt)}</span>
                    <span className="log-user">
                      {log.username ?? '（未知）'}
                      {log.userId != null && <small>#{log.userId}</small>}
                    </span>
                    <span className={`log-action action-${actionClass(log.action)}`}>{log.action}</span>
                    <span className="log-detail-preview">{log.detail ?? '—'}</span>
                    <span className="log-chevron">{open ? '−' : '+'}</span>
                  </button>
                  {open && (
                    <div className="log-row-extra">
                      <div>
                        <small>详情</small>
                        <pre>{log.detail ? prettyDetail(log.detail) : '—'}</pre>
                      </div>
                      <div className="log-row-meta">
                        <span>日志编号 #{log.id}</span>
                        {log.userId != null && <span>用户 ID {log.userId}</span>}
                        {log.ip && <span>IP {log.ip}</span>}
                        {log.userAgent && <span title={log.userAgent}>UA {log.userAgent.slice(0, 72)}</span>}
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        <div className="logs-pagination">
          <button
            type="button"
            className="ghost-btn small"
            disabled={offset <= 0 || loading}
            onClick={() => setOffset(Math.max(0, offset - limit))}
          >
            上一页
          </button>
          <span>
            {offset + 1}–{Math.min(offset + limit, total)} / {total}
          </span>
          <button
            type="button"
            className="ghost-btn small"
            disabled={offset + limit >= total || loading}
            onClick={() => setOffset(offset + limit)}
          >
            下一页
          </button>
        </div>
      </div>
    </div>
  );
}

function prettyDetail(detail: string): string {
  try {
    return JSON.stringify(JSON.parse(detail), null, 2);
  } catch {
    return detail;
  }
}
