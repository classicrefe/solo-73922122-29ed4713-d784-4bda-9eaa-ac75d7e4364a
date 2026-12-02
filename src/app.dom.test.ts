// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { mountApp } from './app';

/** 触发原生 input/change 事件并赋值 */
function setInput(el: HTMLInputElement, value: string): void {
  el.value = value;
  el.dispatchEvent(new window.Event('input', { bubbles: true }));
}

function setSelect(el: HTMLSelectElement, value: string): void {
  el.value = value;
  el.dispatchEvent(new window.Event('change', { bubbles: true }));
}

function click(el: Element): void {
  el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
}

function branchCard(root: HTMLElement, idx: number): HTMLElement {
  return root.querySelectorAll<HTMLElement>('.branch-card')[idx];
}

function copyBox(card: HTMLElement, copyIdx: number): HTMLElement {
  return card.querySelectorAll<HTMLElement>('.copy-box')[copyIdx];
}

function fillRelation(box: HTMLElement, rowIdx: number, father: string, child: string): void {
  const rows = box.querySelectorAll<HTMLElement>('.rel-row');
  const row = rows[rowIdx];
  setInput(row.querySelector<HTMLInputElement>("input[placeholder='父亲编号']")!, father);
  setInput(row.querySelector<HTMLInputElement>("input[placeholder='儿子编号']")!, child);
}

/** 直接写入本地存档并挂载，省去逐格录入 */
function seedState(data: unknown): HTMLElement {
  window.localStorage.setItem('hepu-state-v1', JSON.stringify(data));
  document.body.innerHTML = '<div id="app"></div>';
  const el = document.getElementById('app') as HTMLElement;
  mountApp(el);
  return el;
}

type CopySpec = [string, string][];

function branchState(id: string, name: string, a: CopySpec, b: CopySpec) {
  const mk = (rows: CopySpec, prefix: string) => ({
    relations: rows.map(([father, child], i) => ({ id: `${prefix}${i}`, father, child })),
  });
  return { id, name, copyA: mk(a, `${id}_a`), copyB: mk(b, `${id}_b`) };
}

describe('核谱页端到端走查', () => {
  let root: HTMLElement;

  beforeEach(() => {
    window.localStorage.clear();
    document.body.innerHTML = '<div id="app"></div>';
    root = document.getElementById('app') as HTMLElement;
    mountApp(root);
  });

  it('实测情形一：载入示例，提示两支须一起换并标出换了哪几支', () => {
    const loadBtn = [...root.querySelectorAll('button')].find((b) => b.textContent === '载入示例')!;
    click(loadBtn);

    const text = root.textContent ?? '';
    expect(text).toContain('最少换 2 支');
    expect(text).toContain('第 1、2 支');
    expect(text).toContain('父系链：1 → 2，2 → 4');
    expect(text).toContain('候选选法 4 套');
    expect(text).toContain('作废 2 套');
    expect(text).toContain('成立 2 套');

    // 两张选法卡各有两个标黄（被换掉）的支
    const cards = root.querySelectorAll('.sel-card');
    const swappedCounts = [...cards].map((c) => c.querySelectorAll('.choice-chip.swapped').length);
    expect(swappedCounts).toContain(2);
  });

  it('锁定有效时按锁定重新核对，只剩单类只列一套；解锁后恢复两套', () => {
    click([...root.querySelectorAll('button')].find((b) => b.textContent === '载入示例')!);

    const lockSelect = () => branchCard(root, 0).querySelector<HTMLSelectElement>('.lock-group select')!;
    setSelect(lockSelect(), '1'); // 锁定第 1 支用抄本 B

    let text = root.textContent ?? '';
    expect(text).toContain('只有一类成立');
    expect(text).toContain('当前锁定 1 支');
    expect(text).toContain('候选选法 2 套');
    // 锁定后不再是两类，不再出现“最少换”提示
    expect(text).not.toContain('最少换');

    setSelect(lockSelect(), ''); // 解锁（重渲染后重新查询）
    text = root.textContent ?? '';
    expect(text).toContain('最少换 2 支');
  });

  it('实测情形二：锁定使所有选法作废时退回，保留原锁定与结论', () => {
    click([...root.querySelectorAll('button')].find((b) => b.textContent === '载入示例')!);

    // 把第 1 支抄本 A 改成含双父：1→3、2→3（每次输入后页面整体重渲染，须重新查询）
    click(copyBox(branchCard(root, 0), 0).querySelector('button.add-rel')!);
    fillRelation(copyBox(branchCard(root, 0), 0), 0, '1', '3');
    fillRelation(copyBox(branchCard(root, 0), 0), 1, '2', '3');

    // 未锁定时仍有成立选法（11），结论不是冲突
    let text = root.textContent ?? '';
    expect(text).toContain('成立 1 套');
    expect(text).not.toContain('谱册冲突');

    // 尝试锁定第 1 支 = A，该锁定下 00/01 全部作废，应被退回
    const select = branchCard(root, 0).querySelector<HTMLSelectElement>('.lock-group select')!;
    setSelect(select, '0');

    text = root.textContent ?? '';
    expect(text).toContain('已退回');
    // 重渲染后下拉框回到“不锁定”，原锁定（空）保留
    const selectAfter = branchCard(root, 0).querySelector<HTMLSelectElement>('.lock-group select')!;
    expect(selectAfter.value).toBe('');
    // 原结论保留：仍按未锁定枚举
    expect(text).toContain('成立 1 套');
    expect(text).toContain('候选选法 4 套');
    expect(text).not.toContain('谱册冲突');
  });

  it('录入数据自动保存，重新挂载后仍在', () => {
    const card = branchCard(root, 0);
    fillRelation(copyBox(card, 0), 0, '11', '22');

    document.body.innerHTML = '<div id="app"></div>';
    mountApp(document.getElementById('app')!);
    const input = document
      .querySelectorAll<HTMLElement>('.branch-card')[0]
      .querySelector<HTMLInputElement>("input[placeholder='父亲编号']")!;
    expect(input.value).toBe('11');
  });

  it('规模上限：支数到 12 后不能再加，关系条上限 10', () => {
    const addBranch = () =>
      click([...root.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes('增加一支'))!);
    for (let i = 0; i < 11; i += 1) addBranch();
    expect(root.querySelectorAll('.branch-card').length).toBe(12);
    const addBtn = [...root.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes('增加一支'))!;
    expect((addBtn as HTMLButtonElement).disabled).toBe(true);

    for (let i = 0; i < 9; i += 1) {
      click(copyBox(branchCard(root, 0), 0).querySelector('button.add-rel')!);
    }
    expect(copyBox(branchCard(root, 0), 0).querySelectorAll('.rel-row').length).toBe(10);
    expect(copyBox(branchCard(root, 0), 0).querySelector('button.add-rel')).toBeNull();
  });

  it('编号只填一半给出输入错误提示，且不进行选法核对', () => {
    const card = branchCard(root, 0);
    fillRelation(copyBox(card, 0), 0, '5', '');
    const text = root.textContent ?? '';
    expect(text).toContain('须同时填写');
    expect(text).not.toContain('候选选法');
  });

  function dupInput(): HTMLInputElement {
    return root.querySelector<HTMLInputElement>('input[aria-label="按人物查双父的人物编号"]')!;
  }

  function typePerson(value: string): void {
    const input = dupInput();
    input.value = value;
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
  }

  it('作废明细里按人物查双父：命中总数、前 10 套按枚举顺序，点开列全部父亲与出处', () => {
    // 支1 给父亲 1 或 3，支2 给父亲 4 或 5；任何一套选法人物 2 都有两个不同父亲，共 4 套
    root = seedState({
      branches: [
        branchState('b1', '第 1 支', [['1', '2']], [['3', '2']]),
        branchState('b2', '第 2 支', [['4', '2']], [['5', '2']]),
      ],
      query: { ancestor: '1', descendant: '4' },
      locks: {},
    });
    expect(root.textContent).toContain('按人物查双父');

    typePerson('2');
    const box = root.querySelector<HTMLElement>('.dup-box')!;
    expect(box.textContent).toContain('人物 2');
    expect(box.textContent).toContain('有 4 套给了两个或更多不同父亲');
    expect(box.querySelectorAll('.dup-card')).toHaveLength(4);
    // 原枚举顺序：掩码 0、1、2、3
    const heads = box.querySelectorAll<HTMLElement>('.dup-head');
    expect(heads[0].textContent).toContain('1:A 2:A');
    expect(heads[3].textContent).toContain('1:B 2:B');

    // 点开第四套才列出父亲与出处
    expect(box.querySelectorAll('.dup-father')).toHaveLength(0);
    click(heads[3]);
    const card = root.querySelectorAll<HTMLElement>('.dup-card')[3];
    expect(card.querySelectorAll('.dup-father')).toHaveLength(2);
    expect(card.textContent).toContain('父亲 3');
    expect(card.textContent).toContain('父亲 5');
    expect(card.textContent).toContain('第 1 支（第 1 支）· 抄本 B · 第 1 条');
    expect(card.textContent).toContain('第 2 支（第 2 支）· 抄本 B · 第 1 条');
  });

  it('同一父亲在两本里都出现：不算双父，查人物不误报', () => {
    root = seedState({
      branches: [branchState('b1', '第 1 支', [['1', '2']], [['1', '2']])],
      query: { ancestor: '', descendant: '' },
      locks: {},
    });
    typePerson('2');
    const box = root.querySelector<HTMLElement>('.dup-box')!;
    expect(box.textContent).toContain('均未出现两个不同父亲');
    expect(box.querySelectorAll('.dup-card')).toHaveLength(0);
  });

  it('重复抄录也列明出处：同一父亲两行，展开后两处行号都在', () => {
    root = seedState({
      branches: [
        branchState('b1', '第 1 支', [['1', '2'], ['1', '2']], [['3', '2']]),
        branchState('b2', '第 2 支', [], [['4', '2']]),
      ],
      query: { ancestor: '', descendant: '' },
      locks: {},
    });
    typePerson('2');
    // 支1 选 A（父亲 1 重复两行）、支2 选 B（父亲 4）时命中；选法 1:A 2:A 只有父亲 1，不命中
    const heads = root.querySelectorAll<HTMLElement>('.dup-head');
    expect(heads).toHaveLength(2);
    expect(heads[0].textContent).toContain('1:A 2:B');
    click(heads[0]);
    const card = root.querySelector<HTMLElement>('.dup-card')!;
    expect(card.textContent).toContain('父亲 1');
    expect(card.textContent).toContain('抄本 A · 第 1 条');
    expect(card.textContent).toContain('抄本 A · 第 2 条');
    expect(card.textContent).toContain('父亲 4');
    expect(card.textContent).toContain('抄本 B · 第 1 条');
  });

  it('换人物查双父时不重算总览（总览节点原地保留）', () => {
    root = seedState({
      branches: [
        branchState('b1', '第 1 支', [['1', '2']], [['3', '2']]),
        branchState('b2', '第 2 支', [['2', '1']], [['1', '4']]),
      ],
      query: { ancestor: '1', descendant: '4' },
      locks: {},
    });
    const statsBefore = root.querySelector<HTMLElement>('.stat-row')!;
    const cardsBefore = root.querySelectorAll<HTMLElement>('.sel-card').length;
    expect(cardsBefore).toBeGreaterThan(0);

    typePerson('2');

    // 只重绘了「按人物查双父」这一块：总览的节点仍在原处，未被整体重建
    expect(root.contains(statsBefore)).toBe(true);
    expect(root.querySelector<HTMLElement>('.stat-row')).toBe(statsBefore);
    expect(root.querySelectorAll<HTMLElement>('.sel-card').length).toBe(cardsBefore);
    expect(root.querySelector<HTMLElement>('.dup-box')!.textContent).toContain('人物 2');
  });

  it('试锁被退回时保留正在看的查人物明细', () => {
    // 未锁定时人物 2 在选法 10、11 双父；锁定第 1 支=A 后 00/01 全部作废，应退回
    root = seedState({
      branches: [
        branchState('b1', '第 1 支', [['1', '2'], ['3', '2']], [['1', '2']]),
        branchState('b2', '第 2 支', [['2', '1']], [['1', '2']]),
      ],
      query: { ancestor: '1', descendant: '2' },
      locks: {},
    });
    typePerson('2');
    click(root.querySelectorAll<HTMLElement>('.dup-head')[0]);
    const beforeExpanded = root.querySelectorAll<HTMLElement>('.dup-card .dup-father').length;
    expect(beforeExpanded).toBeGreaterThan(0);

    const select = branchCard(root, 0).querySelector<HTMLSelectElement>('.lock-group select')!;
    // 该锁定会使全部选法作废，被退回
    setSelect(select, '0');

    const text = root.textContent ?? '';
    expect(text).toContain('已退回');

    // 退回后仍停留在人物 2，明细仍展开在原来那套选法上
    const inputAfter = root.querySelector<HTMLInputElement>('input[aria-label="按人物查双父的人物编号"]')!;
    expect(inputAfter.value).toBe('2');
    const cardAfter = root.querySelector<HTMLElement>('.dup-card')!;
    expect(cardAfter.querySelectorAll('.dup-father').length).toBeGreaterThan(0);
    // 锁定确实回到未锁定
    const selectAfter = branchCard(root, 0).querySelector<HTMLSelectElement>('.lock-group select')!;
    expect(selectAfter.value).toBe('');
  });

  it('改录生效后按现状重查同一人物', () => {
    root = seedState({
      branches: [branchState('b1', '第 1 支', [['1', '2']], [['3', '2']])],
      query: { ancestor: '', descendant: '' },
      locks: {},
    });
    typePerson('2');
    // 两支抄本各一个父亲，任一套选法都只有一个父亲
    expect(root.querySelector<HTMLElement>('.dup-box')!.textContent).toContain('均未出现两个不同父亲');

    // 把抄本 B 改成 4→2，再在抄本 A 加一条 5→2：于是 A 有两个父亲，B 仍一个
    const bCard = branchCard(root, 0);
    fillRelation(copyBox(bCard, 1), 0, '4', '2');
    click(copyBox(branchCard(root, 0), 0).querySelector('button.add-rel')!);
    fillRelation(copyBox(branchCard(root, 0), 0), 1, '5', '2');

    const box = root.querySelector<HTMLElement>('.dup-box')!;
    expect(box.textContent).toContain('有 1 套给了两个或更多不同父亲');
    const heads = box.querySelectorAll<HTMLElement>('.dup-head');
    expect(heads).toHaveLength(1);
    expect(heads[0].textContent).toContain('1:A');
    expect(heads[0].textContent).toContain('2 个不同父亲');
  });

  it('总览作废明细只留精简结果，不再逐套列关系图与完整原因', () => {
    click([...root.querySelectorAll('button')].find((b) => b.textContent === '载入示例')!);
    // 载入示例后作废 2 套，明细为掩码 + 原因类别
    const rows = root.querySelectorAll<HTMLElement>('.invalid-summary-row');
    expect(rows).toHaveLength(2);
    expect(root.querySelector('.invalid-detail')!.textContent).not.toContain('两个不同父亲');
    expect(root.querySelectorAll('.invalid-detail .sel-card')).toHaveLength(0);
    expect([...rows].map((r) => r.querySelector('.invalid-kinds')!.textContent)).toEqual(
      expect.arrayContaining(['成环', '双父']),
    );
  });
});
