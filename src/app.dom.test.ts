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
});
