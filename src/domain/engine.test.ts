import { describe, expect, it } from 'vitest';
import {
  analyze,
  applyLocks,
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
    const m01 = result.invalid.find((s) => s.mask === 0b01);
    expect(m01?.reasons.join(' ')).toContain('成环');
  });

  it('mask 10（支1=A、支2=B）因同一人两个父亲作废', () => {
    const result = analyze(twoBranchFixture(), QUERY_1_4, {});
    const m10 = result.invalid.find((s) => s.mask === 0b10);
    expect(m10?.reasons.join(' ')).toContain('两个不同父亲');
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
    const masks = result.valid.map((s) => s.mask).sort();
    expect(masks).toEqual([0b00, 0b11]);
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
    expect(before.valid.length).toBeGreaterThan(0);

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
    expect(result.valid.every((s) => (s.mask & 0b10) === 0)).toBe(true);
  });
});

describe('状态分类', () => {
  it('两份抄本的所有选法都作废 -> 谱册冲突', () => {
    const branches = [
      branch('支1', [['1', '3'], ['2', '3']], [['4', '3'], ['5', '3']]),
    ];
    const result = analyze(branches, { ancestor: '1', descendant: '3' }, {});
    expect(result.status).toBe('conflict');
    expect(result.valid).toHaveLength(0);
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
    expect(result.valid).toHaveLength(2);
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
