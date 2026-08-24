import { useMemo } from "react";

import {
  averageShadowScore,
  findRecord,
  recentDays,
  summarize,
  todayKey,
  totalPractice,
} from "./daily";
import type { DailyRecord } from "./types";

type Props = {
  daily: DailyRecord[];
  totalWords: number;
  coveredWords: number;
  onClose: () => void;
  onClear: () => void;
};

const CHART_DAYS = 30;

export default function StudyLog({
  daily,
  totalWords,
  coveredWords,
  onClose,
  onClear,
}: Props) {
  const today = findRecord(daily, todayKey());
  const series = useMemo(() => recentDays(daily, CHART_DAYS), [daily]);
  const totals = useMemo(() => summarize(daily), [daily]);

  const todayAverage = averageShadowScore(today);
  const hasAnyPractice = totals.activeDays > 0;

  return (
    <div className="library-backdrop">
      <button
        className="backdrop-dismiss"
        type="button"
        aria-label="关闭学习记录"
        onClick={onClose}
      />
      <section
        className="library-panel"
        role="dialog"
        aria-modal="true"
        aria-label="学习记录"
      >
        <header>
          <div>
            <p className="eyebrow">学习记录</p>
            <h2>练习足迹</h2>
          </div>
          <button type="button" onClick={onClose} aria-label="关闭学习记录">
            ×
          </button>
        </header>

        <h3 className="log-heading">今天</h3>
        <div className="log-grid">
          <Tile label="听写单词" value={today.dictWord} />
          <Tile label="听写例句" value={today.dictSentence} />
          <Tile label="跟读单词" value={today.shadowWord} />
          <Tile label="跟读例句" value={today.shadowSentence} />
          <Tile label="学习过词" value={today.studyWord} />
          <Tile
            label="跟读均分"
            value={todayAverage === null ? "—" : Math.round(todayAverage)}
          />
        </div>

        <h3 className="log-heading">最近 {CHART_DAYS} 天</h3>
        {hasAnyPractice ? (
          <ProgressChart series={series} />
        ) : (
          <p className="log-empty">还没有练习记录。练几个词之后这里会出现进步曲线。</p>
        )}

        <h3 className="log-heading">累计</h3>
        <div className="log-grid">
          <Tile label="练习天数" value={totals.activeDays} />
          <Tile label="覆盖词数" value={`${coveredWords}/${totalWords}`} />
          <Tile
            label="听写正确率"
            value={
              totals.dictWord === 0
                ? "—"
                : `${Math.round((totals.dictCorrect / totals.dictWord) * 100)}%`
            }
          />
          <Tile label="跟读次数" value={totals.shadowWord + totals.shadowSentence} />
          <Tile
            label="跟读均分"
            value={
              totals.shadowAverage === null ? "—" : Math.round(totals.shadowAverage)
            }
          />
        </div>

        <button className="log-clear" type="button" onClick={onClear}>
          清空学习记录
        </button>
      </section>
    </div>
  );
}

function Tile({ label, value }: { label: string; value: number | string }) {
  return (
    <div className="log-tile">
      <strong>{value}</strong>
      <small>{label}</small>
    </div>
  );
}

/**
 * 手写 SVG 图表：柱子是每日练习量，折线是跟读均分。
 *
 * 不引图表库——整个项目只有 3 个运行时依赖，为一张折线图加一个库不成比例。
 */
function ProgressChart({ series }: { series: DailyRecord[] }) {
  const width = 100;
  const height = 46;
  const maxPractice = Math.max(1, ...series.map(totalPractice));

  const step = width / series.length;
  const bars = series.map((record, index) => {
    const value = totalPractice(record);
    const barHeight = (value / maxPractice) * (height * 0.72);
    return {
      key: record.date,
      x: index * step + step * 0.18,
      w: step * 0.64,
      y: height - barHeight,
      h: barHeight,
      value,
    };
  });

  // 分数固定按 0-100 映射，纵轴含义才稳定；只连有分数的点
  const scored = series
    .map((record, index) => {
      const average = averageShadowScore(record);
      return average === null
        ? null
        : { x: index * step + step / 2, y: height - (average / 100) * (height * 0.72) };
    })
    .filter((point): point is { x: number; y: number } => point !== null);

  const line = scored.map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(" ");
  const first = series[0]?.date.slice(5).replace("-", "/");
  const last = series[series.length - 1]?.date.slice(5).replace("-", "/");

  return (
    <div className="chart-wrap">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        className="progress-chart"
        role="img"
        aria-label={`最近 ${series.length} 天的练习量与跟读均分`}
      >
        {bars.map((bar) => (
          <rect
            key={bar.key}
            x={bar.x}
            y={bar.y}
            width={bar.w}
            height={bar.h}
            className={bar.value > 0 ? "bar" : "bar empty"}
            rx="0.6"
          />
        ))}
        {scored.length > 1 && <polyline points={line} className="score-line" />}
        {scored.map((point, index) => (
          <circle key={index} cx={point.x} cy={point.y} r="0.9" className="score-dot" />
        ))}
      </svg>
      <div className="chart-legend">
        <span>
          <i className="swatch bar-swatch" /> 每日练习量
        </span>
        <span>
          <i className="swatch line-swatch" /> 跟读均分（0-100）
        </span>
      </div>
      <div className="chart-axis">
        <span>{first}</span>
        <span>{last}</span>
      </div>
    </div>
  );
}
