/**
 * 19 个话题分区。
 *
 * 区间由源 PDF 的标题位置推导，并逐个用边界词的语义核对过。**不要**用 PDF
 * 标题里声明的词数来推导区间：那些数字是错的（例如「商业话题（50词）」实际
 * 只有 45 条），照着累加会让每一段都错位一格。
 *
 * 这里刻意用静态模块而不是再 fetch 一个 topics.json：
 * - 19 个区间精确且连续地铺满 1..800，区间表本身是无损的；
 * - `TOTAL_WORDS` 必须在组件挂载的同一时刻就能同步取到，用于 localStorage
 *   恢复时的钳位——此时 vocabulary 还没 fetch 回来，长度仍是 0；
 * - 侧栏可以立刻渲染出 19 个话题，不必等 ~300 KB 的词库请求。
 */
export type TopicMeta = {
  index: number;
  key: string;
  name: string;
  startId: number;
  endId: number;
};

export const TOPICS: TopicMeta[] = [
  { index: 1, key: "workplace", name: "工作场合", startId: 1, endId: 50 },
  { index: 2, key: "scheduling", name: "日程安排", startId: 51, endId: 90 },
  { index: 3, key: "social", name: "人际", startId: 91, endId: 135 },
  { index: 4, key: "business", name: "商业", startId: 136, endId: 180 },
  { index: 5, key: "hotel", name: "酒店", startId: 181, endId: 225 },
  { index: 6, key: "library", name: "图书馆技术求助", startId: 226, endId: 266 },
  { index: 7, key: "banking", name: "银行", startId: 267, endId: 307 },
  { index: 8, key: "registration", name: "课程注册", startId: 308, endId: 351 },
  { index: 9, key: "health", name: "健康", startId: 352, endId: 402 },
  { index: 10, key: "campus-policy", name: "校园政策", startId: 403, endId: 441 },
  { index: 11, key: "campus-activity", name: "校园活动", startId: 442, endId: 485 },
  { index: 12, key: "psychology", name: "心理学", startId: 486, endId: 530 },
  { index: 13, key: "art", name: "艺术", startId: 531, endId: 570 },
  { index: 14, key: "earth-science", name: "地球科学", startId: 571, endId: 614 },
  { index: 15, key: "ecology", name: "生态", startId: 615, endId: 654 },
  { index: 16, key: "biology", name: "生物", startId: 655, endId: 699 },
  { index: 17, key: "astronomy", name: "天文", startId: 700, endId: 740 },
  { index: 18, key: "history", name: "历史", startId: 741, endId: 790 },
  {
    index: 19,
    key: "environmental-science",
    name: "环境科学",
    startId: 791,
    endId: 800,
  },
];

export const TOTAL_WORDS = TOPICS[TOPICS.length - 1].endId;

// 建一次 id → 话题的查找表，避免每次调用都线性扫描 19 个区间
const TOPIC_BY_ID: TopicMeta[] = (() => {
  const table: TopicMeta[] = new Array(TOTAL_WORDS + 1);
  for (const topic of TOPICS) {
    for (let id = topic.startId; id <= topic.endId; id += 1) {
      table[id] = topic;
    }
  }
  return table;
})();

export function topicOfId(id: number): TopicMeta {
  return TOPIC_BY_ID[id] ?? TOPICS[0];
}

export function topicByKey(key: string): TopicMeta | undefined {
  return TOPICS.find((topic) => topic.key === key);
}

export function topicWordCount(topic: TopicMeta): number {
  return topic.endId - topic.startId + 1;
}
