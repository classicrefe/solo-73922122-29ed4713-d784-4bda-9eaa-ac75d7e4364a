import { makeBranch, makeRelation } from './domain/engine';
import type { Branch, LockMap, Query } from './domain/types';

export interface Notice {
  kind: 'error' | 'warn' | 'info';
  text: string;
}

export interface AppState {
  branches: Branch[];
  query: Query;
  locks: LockMap;
  notice?: Notice;
}

const STORAGE_KEY = 'hepu-state-v1';

export function createInitialState(): AppState {
  return {
    branches: [makeBranch(0)],
    query: { ancestor: '', descendant: '' },
    locks: {},
  };
}

/** 防御性读取本地存档，结构不对就回到初始状态 */
export function loadState(): AppState {
  const fresh = createInitialState();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return fresh;
    const parsed = JSON.parse(raw) as Partial<AppState>;
    if (!Array.isArray(parsed.branches) || parsed.branches.length === 0) return fresh;
    const branches: Branch[] = parsed.branches.map((b) => {
      const branch = b as Branch;
      return {
        id: String(branch.id),
        name: String(branch.name ?? ''),
        copyA: {
          relations: (branch.copyA?.relations ?? []).map((r) => ({
            id: String(r.id),
            father: String(r.father ?? ''),
            child: String(r.child ?? ''),
          })),
        },
        copyB: {
          relations: (branch.copyB?.relations ?? []).map((r) => ({
            id: String(r.id),
            father: String(r.father ?? ''),
            child: String(r.child ?? ''),
          })),
        },
      };
    });
    const locks: LockMap = {};
    for (const [id, v] of Object.entries(parsed.locks ?? {})) {
      if (v === 0 || v === 1) locks[id] = v;
    }
    return {
      branches,
      query: {
        ancestor: String(parsed.query?.ancestor ?? ''),
        descendant: String(parsed.query?.descendant ?? ''),
      },
      locks,
    };
  } catch {
    return fresh;
  }
}

export function saveState(state: AppState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // 隐私模式等场景下静默失败，不影响页内使用
  }
}

/** 载入“两支须一起换”的示例谱册 */
export function loadSampleState(): AppState {
  const b1 = makeBranch(0);
  b1.name = '第 1 支';
  b1.copyA.relations = [
    { ...makeRelation('1', '2') },
  ];
  b1.copyB.relations = [
    { ...makeRelation('2', '1') },
  ];

  const b2 = makeBranch(1);
  b2.name = '第 2 支';
  b2.copyA.relations = [
    { ...makeRelation('1', '2') },
    { ...makeRelation('2', '4') },
  ];
  b2.copyB.relations = [
    { ...makeRelation('4', '2') },
  ];

  return {
    branches: [b1, b2],
    query: { ancestor: '1', descendant: '4' },
    locks: {},
    notice: { kind: 'info', text: '已载入示例：00（A、A）能连成父系，11（B、B）不能连成，01 与 10 均作废，因此两套之间须换 2 支。' },
  };
}
