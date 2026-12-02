import type {
  AnalysisResult,
  Branch,
  ChainStep,
  LockAttemptResult,
  LockMap,
  Query,
  Relation,
  SelectionValidity,
  ValidationResult,
} from './types';

export const MAX_BRANCHES = 12;
export const MAX_RELATIONS_PER_COPY = 10;
export const MAX_RELATIONS = MAX_BRANCHES * 2 * MAX_RELATIONS_PER_COPY; // 240

let relationSeq = 0;
export function makeRelation(father = '', child = ''): Relation {
  relationSeq += 1;
  return { id: `r_${Date.now().toString(36)}_${relationSeq}`, father, child };
}

export function makeBranch(index: number): Branch {
  return {
    id: `b_${Date.now().toString(36)}_${index}`,
    name: `第 ${index + 1} 支`,
    copyA: { relations: [makeRelation()] },
    copyB: { relations: [makeRelation()] },
  };
}

/** 去掉全空的行；统计实际录入条数 */
export function countEnteredRelations(branches: Branch[]): number {
  let n = 0;
  for (const b of branches) {
    for (const copy of [b.copyA, b.copyB]) {
      for (const r of copy.relations) {
        if (r.father.trim() !== '' || r.child.trim() !== '') n += 1;
      }
    }
  }
  return n;
}

/** 录入层面的校验：编号缺项、自身父子、规模上限 */
export function validateInput(branches: Branch[]): ValidationResult {
  const errors: string[] = [];

  if (branches.length > MAX_BRANCHES) {
    errors.push(`最多录 ${MAX_BRANCHES} 支，当前 ${branches.length} 支。`);
  }

  branches.forEach((b) => {
    [b.copyA, b.copyB].forEach((copy, ci) => {
      const copyName = ci === 0 ? '抄本 A' : '抄本 B';
      if (copy.relations.length > MAX_RELATIONS_PER_COPY) {
        errors.push(`${b.name} ${copyName} 最多 ${MAX_RELATIONS_PER_COPY} 条，当前 ${copy.relations.length} 条。`);
      }
      copy.relations.forEach((r, ri) => {
        const bothEmpty = r.father.trim() === '' && r.child.trim() === '';
        if (bothEmpty) return; // 全空行视为待填，不计
        if (r.father.trim() === '' || r.child.trim() === '') {
          errors.push(`${b.name} ${copyName} 第 ${ri + 1} 条：父亲、儿子编号须同时填写。`);
        } else if (r.father.trim() === r.child.trim()) {
          errors.push(`${b.name} ${copyName} 第 ${ri + 1} 条：人物 ${r.father.trim()} 不能是自己的父亲。`);
        }
      });
    });
  });

  const total = countEnteredRelations(branches);
  if (total > MAX_RELATIONS) {
    errors.push(`合计最多 ${MAX_RELATIONS} 条，当前 ${total} 条。`);
  }

  return { ok: errors.length === 0, errors };
}

/** 合并一份选法下各支选中抄本的关系 */
export function collectRelations(branches: Branch[], mask: number): Relation[] {
  const out: Relation[] = [];
  branches.forEach((b, i) => {
    const copy = ((mask >> i) & 1) === 0 ? b.copyA : b.copyB;
    for (const r of copy.relations) {
      if (r.father.trim() === '' && r.child.trim() === '') continue;
      out.push({ id: r.id, father: r.father.trim(), child: r.child.trim() });
    }
  });
  return out;
}

/**
 * 校验一份选法：
 * 1) 同一人有两个不同父亲 -> 作废
 * 2) 成为自己的祖先（父系成环）-> 作废
 */
export function checkSelection(branches: Branch[], mask: number): SelectionValidity {
  const relations = collectRelations(branches, mask);
  const reasons: string[] = [];
  const parentMap = new Map<string, string>();
  const duplicateFathers: string[] = [];

  for (const r of relations) {
    const existing = parentMap.get(r.child);
    if (existing !== undefined && existing !== r.father) {
      duplicateFathers.push(`${r.child}（父亲分别为 ${existing}、${r.father}）`);
    } else if (existing === undefined) {
      parentMap.set(r.child, r.father);
    }
  }
  if (duplicateFathers.length > 0) {
    reasons.push(`同一人有两个不同父亲：${duplicateFathers.join('；')}。`);
  }

  // Kahn 拓扑：每个节点的入度 = 它作为儿子出现的次数（无矛盾时为 0 或 1）
  const indegree = new Map<string, number>();
  const childrenOf = new Map<string, string[]>();
  const nodes = new Set<string>();
  for (const r of relations) {
    nodes.add(r.father).add(r.child);
    indegree.set(r.child, (indegree.get(r.child) ?? 0) + 1);
    const list = childrenOf.get(r.father) ?? [];
    list.push(r.child);
    childrenOf.set(r.father, list);
  }
  const queue: string[] = [];
  for (const node of nodes) {
    if ((indegree.get(node) ?? 0) === 0) queue.push(node);
  }
  let visited = 0;
  while (queue.length > 0) {
    const node = queue.shift()!;
    visited += 1;
    for (const child of childrenOf.get(node) ?? []) {
      const d = (indegree.get(child) ?? 0) - 1;
      indegree.set(child, d);
      if (d === 0) queue.push(child);
    }
  }
  if (visited !== nodes.size) {
    const inCycle = [...nodes].filter((n) => (indegree.get(n) ?? 0) > 0);
    reasons.push(`父系成环，有人成为自己的祖先：${inCycle.join('、')}。`);
  }

  return { mask, ok: reasons.length === 0, reasons, relations, parentMap };
}

/** 沿父系链从后人向上追溯，直到疑似祖先；返回祖先到后人的链，不通则 null */
export function findChain(
  parentMap: Map<string, string>,
  ancestor: string,
  descendant: string,
): ChainStep[] | null {
  if (ancestor === descendant) return [];
  const reversed: ChainStep[] = [];
  let current = descendant;
  const guard = new Set<string>([current]);
  while (current !== ancestor) {
    const father = parentMap.get(current);
    if (father === undefined) return null;
    reversed.push({ father, child: current });
    if (guard.has(father)) return null; // 成环保护（正常情况下不会到这）
    guard.add(father);
    current = father;
  }
  return reversed.reverse();
}

/** 枚举全部 2^n 份选法并核对 */
export function enumerate(branches: Branch[]): SelectionValidity[] {
  const n = branches.length;
  const out: SelectionValidity[] = [];
  for (let mask = 0; mask < 1 << n; mask += 1) {
    out.push(checkSelection(branches, mask));
  }
  return out;
}

/** 掩码是否满足锁定（未锁定的支自由） */
export function satisfiesLocks(mask: number, branches: Branch[], locks: LockMap): boolean {
  return branches.every((b, i) => {
    const locked = locks[b.id];
    return locked === undefined || ((mask >> i) & 1) === locked;
  });
}

function hamming(a: number, b: number): number {
  let x = a ^ b;
  let n = 0;
  while (x > 0) {
    n += x & 1;
    x >>= 1;
  }
  return n;
}

/**
 * 在能连成 / 不能连成两组选法之间，找换抄本数最少的一套配对。
 * 距离相同时取掩码字典序最小的确定性结果。
 */
export function findClosestPair(
  connectable: SelectionValidity[],
  nonConnectable: SelectionValidity[],
  branches: Branch[],
): { a: SelectionValidity; b: SelectionValidity; changedBranches: number[]; distance: number } {
  let best:
    | { a: SelectionValidity; b: SelectionValidity; changedBranches: number[]; distance: number }
    | undefined;
  for (const a of connectable) {
    for (const b of nonConnectable) {
      const distance = hamming(a.mask, b.mask);
      if (best === undefined || distance < best.distance) {
        const changedBranches: number[] = [];
        for (let i = 0; i < branches.length; i += 1) {
          if (((a.mask >> i) & 1) !== ((b.mask >> i) & 1)) changedBranches.push(i + 1);
        }
        best = { a, b, changedBranches, distance };
      }
    }
  }
  return best!;
}

function emptyResult(query: Query): AnalysisResult {
  return {
    status: 'empty',
    inputErrors: [],
    totalSelections: 0,
    invalidCount: 0,
    valid: [],
    invalid: [],
    query,
  };
}

/** 主入口：按当前数据与锁定重新核对 */
export function analyze(branches: Branch[], query: Query, locks: LockMap): AnalysisResult {
  const trimmedQuery: Query = { ancestor: query.ancestor.trim(), descendant: query.descendant.trim() };

  if (countEnteredRelations(branches) === 0) return emptyResult(trimmedQuery);

  const validation = validateInput(branches);
  if (!validation.ok) {
    return { ...emptyResult(trimmedQuery), status: 'invalid-input', inputErrors: validation.errors };
  }

  const all = enumerate(branches).filter((s) => satisfiesLocks(s.mask, branches, locks));
  const valid = all.filter((s) => s.ok);
  const invalid = all.filter((s) => !s.ok);

  if (valid.length === 0) {
    return {
      status: 'conflict',
      inputErrors: [],
      totalSelections: all.length,
      invalidCount: invalid.length,
      conflictSample: invalid[0],
      valid,
      invalid,
      query: trimmedQuery,
    };
  }

  if (trimmedQuery.ancestor === '' || trimmedQuery.descendant === '') {
    return {
      status: 'no-query',
      inputErrors: [],
      totalSelections: all.length,
      invalidCount: invalid.length,
      valid,
      invalid,
      query: trimmedQuery,
    };
  }

  if (trimmedQuery.ancestor === trimmedQuery.descendant) {
    return {
      status: 'invalid-input',
      inputErrors: ['疑似祖先与疑似后人须为不同人物编号。'],
      totalSelections: all.length,
      invalidCount: invalid.length,
      valid,
      invalid,
      query: trimmedQuery,
    };
  }

  const connectable: SelectionValidity[] = [];
  const nonConnectable: SelectionValidity[] = [];
  for (const s of valid) {
    const chain = findChain(s.parentMap, trimmedQuery.ancestor, trimmedQuery.descendant);
    if (chain === null) nonConnectable.push(s);
    else connectable.push(s);
  }

  if (connectable.length === 0 || nonConnectable.length === 0) {
    const only = connectable[0];
    return {
      status: 'single',
      inputErrors: [],
      totalSelections: all.length,
      invalidCount: invalid.length,
      valid,
      invalid,
      connectable: only,
      nonConnectable: nonConnectable[0],
      chain: only ? findChain(only.parentMap, trimmedQuery.ancestor, trimmedQuery.descendant) ?? undefined : undefined,
      query: trimmedQuery,
    };
  }

  const pair = findClosestPair(connectable, nonConnectable, branches);
  const chain = findChain(pair.a.parentMap, trimmedQuery.ancestor, trimmedQuery.descendant)!;
  return {
    status: 'pair',
    inputErrors: [],
    totalSelections: all.length,
    invalidCount: invalid.length,
    valid,
    invalid,
    connectable: pair.a,
    nonConnectable: pair.b,
    changedBranches: pair.changedBranches,
    minChanges: pair.distance,
    chain,
    query: trimmedQuery,
  };
}

/**
 * 尝试应用新的锁定。
 * 若新锁定下所有选法都作废（谱册冲突），退回并保留原锁定与原结论。
 */
export function applyLocks(
  branches: Branch[],
  query: Query,
  currentLocks: LockMap,
  nextLocks: LockMap,
): LockAttemptResult {
  const trial = analyze(branches, query, nextLocks);
  if (trial.status === 'conflict') {
    return {
      accepted: false,
      message: '该锁定会使所有选法作废，已退回，原锁定与核对结论保留。',
      locks: currentLocks,
      analysis: analyze(branches, query, currentLocks),
    };
  }
  return { accepted: true, locks: nextLocks, analysis: trial };
}
