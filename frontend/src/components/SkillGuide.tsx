import { useEffect, useRef, useState } from 'react';
import Tile from './Tile';
import type { Tile as TileCode } from '../types';
import { SKILL_GUIDE, type GuideTile, type SkillGuideEntry } from '../skillsGuideData';

interface SkillGuideProps {
  onClose: () => void;
}

function GuideTileView({ item }: { item: GuideTile }) {
  const tone = item.tone;
  const faceDown = tone === 'hidden';
  const highlighted = tone === 'win' || tone === 'wild' || tone === 'locked';
  const dimmed = tone === 'muted' || tone === 'called' || tone === 'hidden';
  return (
    <span className="guide-tile-item">
      <Tile
        tile={item.tile as TileCode}
        size="sm"
        faceDown={faceDown}
        highlighted={highlighted}
        dimmed={dimmed}
        title={item.label ?? undefined}
        className={tone ? `guide-tile-${tone}` : ''}
      />
      {item.label && <span className="guide-tile-label">{item.label}</span>}
    </span>
  );
}

function GuideOverview({
  onSelect,
}: {
  onSelect: (id: string) => void;
}) {
  return (
    <>
      <header className="skill-guide-head">
        <div>
          <p className="skill-guide-kicker">SKILL ARCHIVE · 14</p>
          <h2 id="skill-guide-title">技能说明</h2>
          <p className="skill-guide-sub">
            技能模式会在开局为每位玩家随机分配一个互不重复的技能。点击任意技能卡片，查看详细规则与重要图解示例。
          </p>
          <div className="skill-guide-pills">
            <span>14 项技能</span>
            <span>随机不重复</span>
            <span>发动大字动画</span>
            <span>动画期间暂停思考计时</span>
          </div>
        </div>
      </header>

      <div className="guide-grid">
        {SKILL_GUIDE.map((entry, idx) => (
          <button
            key={entry.id}
            type="button"
            className="guide-card"
            onClick={() => onSelect(entry.id)}
          >
            <span className="guide-card-top">
              <span className="guide-seal">{String(idx + 1).padStart(2, '0')}</span>
              <span className="guide-card-name">{entry.name}</span>
            </span>
            <span className="guide-card-cat">{entry.category}</span>
            <span className="guide-card-brief">{entry.brief}</span>
            <span className="guide-card-more">查看详细规则与图解 →</span>
          </button>
        ))}
      </div>

      <footer className="skill-guide-foot">
        <span>房间创建与房间设置中可配置「开局显示技能」；若隐藏，则在技能首次发动后显示在对应玩家旁。</span>
      </footer>
    </>
  );
}

function GuideDetail({
  entry,
  onBack,
  onNavigate,
  prev,
  next,
}: {
  entry: SkillGuideEntry;
  onBack: () => void;
  onNavigate: (id: string) => void;
  prev?: SkillGuideEntry;
  next?: SkillGuideEntry;
}) {
  const index = SKILL_GUIDE.findIndex((s) => s.id === entry.id);
  return (
    <>
      <header className="skill-guide-head detail">
        <div className="guide-detail-title-row">
          <button type="button" className="guide-back-btn" onClick={onBack}>
            ← 返回技能列表
          </button>
          <span className="skill-guide-kicker">SKILL DETAIL · {String(index + 1).padStart(2, '0')} / {SKILL_GUIDE.length}</span>
        </div>
        <div className="guide-detail-heading">
          <span className="guide-seal large">{String(index + 1).padStart(2, '0')}</span>
          <div>
            <h2 id="skill-guide-title">{entry.name}</h2>
            <span className="guide-card-cat">{entry.category}</span>
          </div>
        </div>
        <p className="skill-guide-sub">{entry.summary}</p>
      </header>

      <div className="guide-detail-body">
        <section className="guide-section">
          <h3>规则详解</h3>
          <ol className="guide-rules">
            {entry.rules.map((rule, i) => (
              <li key={i}>{rule}</li>
            ))}
          </ol>
        </section>

        {entry.tips.length > 0 && (
          <section className="guide-tips">
            <h3>要点提示</h3>
            <ul>
              {entry.tips.map((tip, i) => (
                <li key={i}>{tip}</li>
              ))}
            </ul>
          </section>
        )}

        <section className="guide-section">
          <h3>图解示例</h3>
          <div className="guide-examples">
            {entry.examples.map((ex, ei) => (
              <article key={ei} className="guide-example">
                <header>
                  <span className="guide-example-no">例 {ei + 1}</span>
                  <h4>{ex.title}</h4>
                </header>
                {ex.description && <p className="guide-example-desc">{ex.description}</p>}
                <div className="guide-diagram">
                  {ex.rows.map((row, ri) => (
                    <div key={ri} className="guide-diagram-line">
                      <div className="guide-diagram-row">
                        <span className="guide-row-label">{row.label}</span>
                        <div className="guide-row-content">
                          {row.tiles && row.tiles.length > 0 && (
                            <div className="guide-tile-row">
                              {row.tiles.map((t, ti) => (
                                <GuideTileView key={ti} item={t} />
                              ))}
                            </div>
                          )}
                          {row.text && <span className="guide-row-text">{row.text}</span>}
                          {row.note && <span className="guide-row-note">{row.note}</span>}
                        </div>
                      </div>
                      {ri < ex.rows.length - 1 && <span className="guide-row-arrow" aria-hidden="true">↓</span>}
                    </div>
                  ))}
                </div>
                {ex.callout && <p className="guide-callout">{ex.callout}</p>}
              </article>
            ))}
          </div>
        </section>
      </div>

      <footer className="skill-guide-foot guide-detail-nav">
        {prev ? (
          <button type="button" className="guide-nav-btn" onClick={() => onNavigate(prev.id)}>
            <span>← 上一个</span>
            <strong>{prev.name}</strong>
          </button>
        ) : (
          <span className="guide-nav-spacer" />
        )}
        <button type="button" className="guide-back-btn" onClick={onBack}>
          返回技能列表
        </button>
        {next ? (
          <button type="button" className="guide-nav-btn next" onClick={() => onNavigate(next.id)}>
            <span>下一个 →</span>
            <strong>{next.name}</strong>
          </button>
        ) : (
          <span className="guide-nav-spacer" />
        )}
      </footer>
    </>
  );
}

export default function SkillGuide({ onClose }: SkillGuideProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  const selectedIndex = SKILL_GUIDE.findIndex((s) => s.id === selectedId);
  const selected = selectedIndex >= 0 ? SKILL_GUIDE[selectedIndex] : null;
  const prev = selectedIndex > 0 ? SKILL_GUIDE[selectedIndex - 1] : undefined;
  const next = selectedIndex >= 0 && selectedIndex < SKILL_GUIDE.length - 1 ? SKILL_GUIDE[selectedIndex + 1] : undefined;

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
  }, [selectedId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      setSelectedId((curr) => {
        if (curr) return null;
        closeRef.current();
        return curr;
      });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div
      className="modal-backdrop skill-guide-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="skill-guide-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="skill-guide-title"
      >
        <button type="button" className="skill-guide-close" onClick={onClose} aria-label="关闭技能说明">
          ✕
        </button>
        <div className="skill-guide-scroll" ref={scrollRef}>
          {selected ? (
            <GuideDetail
              entry={selected}
              onBack={() => setSelectedId(null)}
              onNavigate={setSelectedId}
              prev={prev}
              next={next}
            />
          ) : (
            <GuideOverview onSelect={setSelectedId} />
          )}
        </div>
      </div>
    </div>
  );
}
