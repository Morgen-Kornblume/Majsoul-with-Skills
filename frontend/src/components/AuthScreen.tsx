import { useState, type FormEvent } from 'react';
import type { AuthUser, UserStats } from '../types';
import { apiRequest } from '../socket';

interface AuthScreenProps {
  onAuthed: (token: string, user: AuthUser, stats?: UserStats) => void;
  notice?: string | null;
  onOpenSkillGuide: () => void;
}

type Mode = 'login' | 'register';

export default function AuthScreen({ onAuthed, notice, onOpenSkillGuide }: AuthScreenProps) {
  const [mode, setMode] = useState<Mode>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [nickname, setNickname] = useState('');
  const [guestName, setGuestName] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const finish = async (token: string, user: AuthUser) => {
    const me = await apiRequest<{ user: AuthUser; stats: UserStats }>('/api/auth/me', { token });
    onAuthed(token, me.ok && me.user ? me.user : user, me.ok ? me.stats : undefined);
  };

  const submitAuth = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError(null);
    const u = username.trim();
    if (!u || !password) {
      setError('请输入用户名和密码');
      return;
    }
    if (mode === 'register') {
      if (!/^[A-Za-z0-9_]{3,20}$/.test(u)) {
        setError('用户名需为 3–20 位字母、数字或下划线');
        return;
      }
      if (password.length < 8 || password.length > 72) {
        setError('密码长度需为 8–72 位');
        return;
      }
    }
    setBusy(mode);
    const res = await apiRequest<{ token: string; user: AuthUser }>(`/api/auth/${mode}`, {
      method: 'POST',
      body: { username: u, password, nickname: nickname.trim() || undefined },
    });
    setBusy(null);
    if (!res.ok || !res.token || !res.user) {
      setError(res.error ?? (mode === 'login' ? '登录失败' : '注册失败'));
      return;
    }
    await finish(res.token, res.user);
  };

  const loginAsGuest = async () => {
    if (busy) return;
    setError(null);
    setBusy('guest');
    const res = await apiRequest<{ token: string; user: AuthUser }>('/api/auth/guest', {
      method: 'POST',
      body: { nickname: guestName.trim() || undefined },
    });
    setBusy(null);
    if (!res.ok || !res.token || !res.user) {
      setError(res.error ?? '游客登录失败');
      return;
    }
    await finish(res.token, res.user);
  };

  return (
    <div className="auth-shell">
      <div className="bg-layer bg-seigaiha" aria-hidden="true" />
      <div className="bg-glow bg-glow-a" aria-hidden="true" />
      <div className="bg-glow bg-glow-b" aria-hidden="true" />
      <div className="petals" aria-hidden="true">
        {Array.from({ length: 8 }).map((_, i) => (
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
          <button type="button" className="ghost-btn small" onClick={onOpenSkillGuide}>
            技能说明
          </button>
          <span className="conn-pill">
            <span className="conn-dot" />
            纯网页运行 · 无需安装
          </span>
        </div>
      </header>

      <main className="auth-main">
        <section className="auth-intro">
          <div className="eyebrow">
            <span className="eyebrow-line" />
            登录 · 牌谱 · 行为日志 · 联机对战
          </div>
          <h1>
            落座之前，
            <br />
            <span className="gold-text">先留下你的名字。</span>
          </h1>
          <p>
            账号用于保存你的牌谱、对局统计与行为日志。登录后可以在大厅创建带密码的四人 / 三人房间、邀请好友、一键加入等待中的房间，
            也可以在允许观战的房间中实时观战。
          </p>
          <div className="auth-feature-list">
            <div>
              <strong>牌谱留存</strong>
              <span>每场对局记录完整行动日志、每局结果与终局顺位，可在「我的牌谱」中回看。</span>
            </div>
            <div>
              <strong>行为日志</strong>
              <span>登录、建房、鸣牌、和牌等关键行为全部入库；普通玩家查看自己的记录，管理员可查询全部。</span>
            </div>
            <div>
              <strong>游客也能玩</strong>
              <span>不想注册？一键游客登录同样可以完整游玩并留下牌谱与日志。</span>
            </div>
          </div>
        </section>

        <section className="panel auth-card">
          <div className="auth-tabs" role="tablist">
            <button
              type="button"
              className={mode === 'login' ? 'active' : ''}
              onClick={() => {
                setMode('login');
                setError(null);
              }}
            >
              登录
            </button>
            <button
              type="button"
              className={mode === 'register' ? 'active' : ''}
              onClick={() => {
                setMode('register');
                setError(null);
              }}
            >
              注册新账号
            </button>
          </div>

          {notice && <div className="auth-notice">{notice}</div>}
          {error && <div className="auth-error">{error}</div>}

          <form onSubmit={submitAuth} className="auth-form">
            <label className="field">
              <span className="field-label">用户名</span>
              <input
                className="text-input"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="3–20 位字母、数字或下划线"
                autoComplete="username"
                maxLength={20}
                disabled={busy !== null}
              />
            </label>
            <label className="field">
              <span className="field-label">密码</span>
              <input
                className="text-input"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={mode === 'register' ? '设置 8–72 位密码' : '输入密码'}
                autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                maxLength={72}
                disabled={busy !== null}
              />
            </label>
            {mode === 'register' && (
              <label className="field">
                <span className="field-label">昵称（牌桌显示名，可选）</span>
                <input
                  className="text-input"
                  value={nickname}
                  onChange={(e) => setNickname(e.target.value)}
                  placeholder="不填则使用用户名前 12 位"
                  maxLength={12}
                  disabled={busy !== null}
                />
              </label>
            )}
            <button type="submit" className="primary-btn big auth-submit" disabled={busy !== null}>
              {busy === 'login' ? '正在登录…' : busy === 'register' ? '正在注册…' : mode === 'login' ? '登录' : '注册并登录'}
              <span className="btn-arrow">→</span>
            </button>
          </form>

          <div className="auth-divider">
            <span>或</span>
          </div>

          <div className="guest-box">
            <div className="guest-copy">
              <strong>游客试玩</strong>
              <span>无需注册，直接生成游客账号</span>
            </div>
            <div className="guest-form">
              <input
                className="text-input"
                value={guestName}
                onChange={(e) => setGuestName(e.target.value)}
                placeholder="游客昵称（可选）"
                maxLength={12}
                disabled={busy !== null}
              />
              <button type="button" className="secondary-btn" onClick={() => void loginAsGuest()} disabled={busy !== null}>
                {busy === 'guest' ? '正在进入…' : '游客快速开始'}
              </button>
            </div>
          </div>

          <p className="auth-footnote">登录状态会保存在本机浏览器；退出登录后当前会话立即失效。</p>
        </section>
      </main>

      <footer className="lobby-footer auth-footer">
        <span>雀魂演武场 v0.2 · 账号 / 牌谱 / 观战 / 流局满贯</span>
        <span>纯网页运行，无需安装 · Docker 一键部署 · 仅供学习与技术演示</span>
      </footer>
    </div>
  );
}
