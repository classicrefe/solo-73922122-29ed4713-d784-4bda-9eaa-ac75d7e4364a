import { describe, expect, it } from 'vitest';
import {
  analyze,
  analyzeDuplicateFather,
  applyLocks,
  checkSelection,
  enumerate,
  findChain,
  validateInput,
} from './engine';
import type { Branch, Query, Relation } from './types';

let seq = 0;
function rel(father: string, child: string): Relation {
  seq += 1;
  return { id: `t${seq}`, father, child };
}

function branch(name: string, a: [string, string][], b: [string, string][]): Branch {
  return {
    id: `br_${name}`,
    name,
    copyA: { relations: a.map(([f, c]) => rel(f, c)) },
    copyB: { relations: b.map(([f, c]) => rel(f, c)) },
  };
}

const QUERY_1_4: Query = { ancestor: '1', descendant: '4' };

/**
 * 实测情形一：两支须一起换
 * 支1：A=[1→2]            B=[2→1]
 * 支2：A=[1→2, 2→4]       B=[4→2]
 * 掩码位 i 对应第 i+1 支（0=A，1=B）：
 * 00 成立且 1→2→4 连得上；01 成环作废；10 双父作废；11 成立但连不上
 * 能连成 {00}、不能连成 {11}，最少换 2 支。
 */
function twoBranchFixture(): Branch[] {
  return [
    branch('支1', [['1', '2']], [['2', '1']]),
    branch('支2', [['1', '2'], ['2', '4']], [['4', '2']]),
  ];
}

describe('analyze：两支须一起换', () => {
  it('mask 01（支1=B、支2=A）因成为自己的祖先（成环）作废', () => {
    const result = analyze(twoBranchFixture(), QUERY_1_4, {});
    const m01 = checkSelection(twoBranchFixture(), 0b01);
    expect(m01.ok).toBe(false);
    expect(m01.reasons.join(' ')).toContain('成环');
    expect(result.invalidSamples.find((s) => s.mask === 0b01)?.kinds).toContain('cycle');
  });

  it('mask 10（支1=A、支2=B）因同一人两个父亲作废', () => {
    const result = analyze(twoBranchFixture(), QUERY_1_4, {});
    const m10 = checkSelection(twoBranchFixture(), 0b10);
    expect(m10.ok).toBe(false);
    expect(m10.reasons.join(' ')).toContain('两个不同父亲');
    expect(result.invalidSamples.find((s) => s.mask === 0b10)?.kinds).toContain('duplicate-father');
  });

  it('两套选法之间最少换 2 支，且标出第 1、2 支', () => {
    const result = analyze(twoBranchFixture(), QUERY_1_4, {});
    expect(result.status).toBe('pair');
    expect(result.minChanges).toBe(2);
    expect(result.changedBranches).toEqual([1, 2]);
    expect(result.connectable?.mask).toBe(0b00);
    expect(result.nonConnectable?.mask).toBe(0b11);
  });

  it('能连成的一套给出祖先到后人的父系链', () => {
    const result = analyze(twoBranchFixture(), QUERY_1_4, {});
    expect(result.chain).toEqual([
      { father: '1', child: '2' },
      { father: '2', child: '4' },
    ]);
  });

  it('不存在距离 1 的跨类配对（01、10 全部作废）', () => {
    const result = analyze(twoBranchFixture(), QUERY_1_4, {});
    const masks = enumerate(twoBranchFixture())
      .filter((s) => s.ok)
      .map((s) => s.mask)
      .sort();
    expect(masks).toEqual([0b00, 0b11]);
    expect(result.validCount).toBe(2);
    expect(result.invalidCount).toBe(2);
  });

  it('总览只保留精简结果，不再逐套留存关系图与完整原因', () => {
    const result = analyze(twoBranchFixture(), QUERY_1_4, {});
    expect(result.invalidSamples).toHaveLength(2);
    expect(result.invalidSamples[0]).not.toHaveProperty('relations');
    expect(result.invalidSamples[0]).not.toHaveProperty('reasons');
  });
});

describe('锁定与退回', () => {
  /**
   * 实测情形二：锁定被退回
   * 支1 的 A 本身含双父（1→3、2→3），锁定支1=A 时 00/01 全部作废；
   * 不锁定时 mask 11 成立，因此原结论仍有有效选法。
   */
  function lockFixture(): Branch[] {
    return [
      branch('支1', [['1', '3'], ['2', '3']], [['2', '1']]),
      branch('支2', [['1', '2']], [['2', '1']]),
    ];
  }

  it('锁定导致全部作废时退回，保留空锁定与原结论', () => {
    const branches = lockFixture();
    const before = analyze(branches, { ancestor: '1', descendant: '3' }, {});
    expect(before.validCount).toBeGreaterThan(0);

    const attempt = applyLocks(branches, { ancestor: '1', descendant: '3' }, {}, { br_支1: 0 });
    expect(attempt.accepted).toBe(false);
    expect(attempt.message).toContain('退回');
    expect(attempt.locks).toEqual({});
    expect(attempt.analysis.status).not.toBe('conflict');
  });

  it('有效锁定被接受，并按锁定重新核对，只剩单类时只列一套', () => {
    const branches = twoBranchFixture();
    const attempt = applyLocks(branches, QUERY_1_4, {}, { br_支1: 1 });
    expect(attempt.accepted).toBe(true);
    expect(attempt.locks).toEqual({ br_支1: 1 });
    // 支1 锁 B 后：01 成环作废，11 成立但连不上，只有“不能连成”一类
    expect(attempt.analysis.status).toBe('single');
    expect(attempt.analysis.connectable).toBeUndefined();
    expect(attempt.analysis.nonConnectable?.mask).toBe(0b11);
  });

  it('解锁后恢复完整枚举，重新得到两套结论', () => {
    const branches = twoBranchFixture();
    const locked = applyLocks(branches, QUERY_1_4, {}, { br_支1: 1 });
    expect(locked.accepted).toBe(true);
    const unlocked = applyLocks(branches, QUERY_1_4, locked.locks, {});
    expect(unlocked.accepted).toBe(true);
    expect(unlocked.analysis.status).toBe('pair');
    expect(unlocked.analysis.minChanges).toBe(2);
  });

  it('锁定后枚举只包含满足锁定的选法', () => {
    const branches = twoBranchFixture();
    const result = analyze(branches, QUERY_1_4, { br_支2: 0 });
    expect(result.totalSelections).toBe(2);
    const lockedSelections = enumerate(branches).filter((s) => (s.mask & 0b10) === 0);
    expect(lockedSelections).toHaveLength(2);
    expect(result.validCount).toBeGreaterThan(0);
  });
});

describe('按人物查双父', () => {
  /**
   * 三支：支1 A=[1→2]、B=[3→2]；支2 A=[]、B=[4→2]；支3 两份皆空。
   * 掩码 bit0=支1、bit1=支2、bit2=支3。
   * 人物 2 只有在支1 选 B（父亲 3）且支2 选 B（父亲 4）时才有两个不同父亲，
   * 即 mask 3、7；支2 选 A 时支1=B 只有父亲 3，所以 mask 2、6 只有父亲 1、4 也命中，共 4 套。
   */
  function dupFixture(): Branch[] {
    return [
      branch('支1', [['1', '2']], [['3', '2']]),
      branch('支2', [], [['4', '2']]),
      branch('支3', [], []),
    ];
  }

  it('同一选法只计一次，命中总数与前 10 套按原枚举顺序', () => {
    const dup = analyzeDuplicateFather(dupFixture(), {}, '2');
    expect(dup.status).toBe('found');
    expect(dup.hitCount).toBe(4);
    expect(dup.hits).toEqual([2, 3, 6, 7]);
    expect(dup.hits).toEqual([...dup.hits].sort((a, b) => a - b));
    expect(dup.totalSelections).toBe(8);
  });

  it('重复抄录：同一父亲出现多次只算一个父亲，但每一处出处都列明', () => {
    // 支1 A 里 1→2 抄了两行；支3 A 又抄了一次；支1 B 是 9→2，支2 B 是 3→2。
    const branches: Branch[] = [
      branch('支1', [['1', '2'], ['1', '2']], [['9', '2']]),
      branch('支2', [], [['3', '2']]),
      branch('支3', [['1', '2']], []),
    ];
    const dup = analyzeDuplicateFather(branches, {}, '2');
    // mask 0（A、A、A）与 mask 4（A、A、B）只有父亲 1 的多次重复，不算双父。
    expect(dup.hits).not.toContain(0);
    expect(dup.hits).not.toContain(4);
    expect(dup.hits).toEqual([1, 2, 3, 6, 7]);
    const mask2 = dup.hitDetails[dup.hits.indexOf(2)];
    expect(mask2.distinctFatherCount).toBe(2);
    const father1 = mask2.fathers.find((f) => f.father === '1')!;
    // 支1 A 的两行都列出来，行号分别为 1、2；支3 A 是第三次抄录
    expect(father1.sources).toHaveLength(3);
    expect(father1.sources.map((s) => `${s.branchIndex}:${s.row}`)).toEqual(['1:1', '1:2', '3:1']);
  });

  it('同一父亲在两本里都出现：不因此算双父', () => {
    // 同一对 1→2 在支1 的 A、B 两份抄本里各写一次；任一套选法只取其中一本，
    // 2 始终只有一个父亲 1，不应命中。
    const branches = [branch('支1', [['1', '2']], [['1', '2']])];
    const dup = analyzeDuplicateFather(branches, {}, '2');
    expect(dup.status).toBe('none');
    expect(dup.hitCount).toBe(0);
    expect(dup.totalSelections).toBe(2);
  });

  it('只列前 10 套，其余以命中总数与未列出数说明', () => {
    const branches: Branch[] = [];
    for (let i = 0; i < 6; i += 1) {
      branches.push(branch(`支${i + 1}`, [[String(10 + i * 2), '2']], [[String(11 + i * 2), '2']]));
    }
    // 每支抄本 A/B 各给 2 一个不同父亲，任何一套选法都命中；共 64 套
    const dup = analyzeDuplicateFather(branches, {}, '2');
    expect(dup.hitCount).toBe(64);
    expect(dup.hits).toHaveLength(10);
    expect(dup.hiddenHitCount).toBe(54);
    expect(dup.hits).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it('只在当前锁定下核对，换锁定后重查', () => {
    const branches = dupFixture();
    const id1 = branches[0].id;
    const unlocked = analyzeDuplicateFather(branches, {}, '2');
    expect(unlocked.hitCount).toBe(4);
    const lockedA = analyzeDuplicateFather(branches, { [id1]: 0 }, '2');
    expect(lockedA.hitCount).toBe(2);
    const lockedB = analyzeDuplicateFather(branches, { [id1]: 1 }, '2');
    expect(lockedB.hitCount).toBe(2);
    expect(lockedB.totalSelections).toBe(4);
  });

  it('没有双父命中时 status 为 none', () => {
    const branches = [branch('支1', [['1', '2']], [['1', '2']])];
    const dup = analyzeDuplicateFather(branches, {}, '2');
    expect(dup.status).toBe('none');
    expect(dup.hitCount).toBe(0);
  });

  it('未填人物编号为 no-person；录入有误时给出输入错误', () => {
    expect(analyzeDuplicateFather(dupFixture(), {}, '   ').status).toBe('no-person');
    const bad = analyzeDuplicateFather([branch('支1', [['1', '']], [])], {}, '2');
    expect(bad.status).toBe('invalid-input');
    expect(bad.inputErrors.join(' ')).toContain('同时填写');
  });

  it('只判双父，不计算最少换本：换人物查询不带 minChanges', () => {
    const dup = analyzeDuplicateFather(dupFixture(), {}, '2');
    expect(dup).not.toHaveProperty('minChanges');
    expect(dup).not.toHaveProperty('chain');
  });
});

describe('状态分类', () => {
  it('两份抄本的所有选法都作废 -> 谱册冲突', () => {
    const branches = [
      branch('支1', [['1', '3'], ['2', '3']], [['4', '3'], ['5', '3']]),
    ];
    const result = analyze(branches, { ancestor: '1', descendant: '3' }, {});
    expect(result.status).toBe('conflict');
    expect(result.validCount).toBe(0);
    expect(result.conflictSample?.reasons.length).toBeGreaterThan(0);
  });

  it('所有成立选法都连不上 -> 只有一类，只列一套', () => {
    const branches = [branch('支1', [['1', '2']], [['2', '1']])];
    const result = analyze(branches, { ancestor: '1', descendant: '9' }, {});
    expect(result.status).toBe('single');
    expect(result.connectable).toBeUndefined();
    expect(result.nonConnectable).toBeDefined();
  });

  it('所有成立选法都连得上 -> 同样只列一套，并给出父系链', () => {
    const branches = [
      branch('支1', [['1', '2']], [['1', '2']]),
      branch('支2', [['2', '5']], [['2', '5']]),
    ];
    const result = analyze(branches, { ancestor: '1', descendant: '5' }, {});
    expect(result.status).toBe('single');
    expect(result.connectable).toBeDefined();
    expect(result.nonConnectable).toBeUndefined();
    expect(result.chain).toEqual([
      { father: '1', child: '2' },
      { father: '2', child: '5' },
    ]);
  });

  it('核对目标未填全 -> no-query，仍给出成立选法数量', () => {
    const branches = [branch('支1', [['1', '2']], [['2', '1']])];
    const result = analyze(branches, { ancestor: '', descendant: '' }, {});
    expect(result.status).toBe('no-query');
    expect(result.validCount).toBe(2);
  });

  it('祖先与后人同号 -> 输入错误', () => {
    const branches = [branch('支1', [['1', '2']], [['2', '1']])];
    const result = analyze(branches, { ancestor: '1', descendant: '1' }, {});
    expect(result.status).toBe('invalid-input');
    expect(result.inputErrors.join(' ')).toContain('不同人物');
  });

  it('没有任何录入 -> empty', () => {
    const empty: Branch = {
      id: 'x',
      name: '空支',
      copyA: { relations: [{ id: 'e1', father: '', child: '' }] },
      copyB: { relations: [{ id: 'e2', father: '', child: '' }] },
    };
    expect(analyze([empty], { ancestor: '', descendant: '' }, {}).status).toBe('empty');
  });
});

describe('输入校验', () => {
  it('编号只填一半时报错', () => {
    const bad = branch('支1', [['1', '']], []);
    const v = validateInput([bad]);
    expect(v.ok).toBe(false);
    expect(v.errors.join(' ')).toContain('同时填写');
  });

  it('自身父子报错', () => {
    const bad = branch('支1', [['7', '7']], []);
    expect(validateInput([bad]).ok).toBe(false);
  });

  it('同一对父子在不同抄本重复不报错（同一父亲）', () => {
    const ok = branch('支1', [['1', '2']], [['1', '2']]);
    expect(validateInput([ok]).ok).toBe(true);
  });
});

describe('findChain 父系追溯', () => {
  it('沿父系向上追溯到祖先', () => {
    const parentMap = new Map([
      ['4', '2'],
      ['2', '1'],
    ]);
    expect(findChain(parentMap, '1', '4')).toEqual([
      { father: '1', child: '2' },
      { father: '2', child: '4' },
    ]);
  });

  it('链中断返回 null', () => {
    const parentMap = new Map([['4', '2']]);
    expect(findChain(parentMap, '1', '4')).toBeNull();
  });
});
