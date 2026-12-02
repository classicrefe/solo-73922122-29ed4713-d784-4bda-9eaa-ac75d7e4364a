import {
  analyze,
  analyzeDuplicateFather,
  applyLocks,
  countEnteredRelations,
  makeBranch,
  makeRelation,
  MAX_BRANCHES,
  MAX_RELATIONS,
  MAX_RELATIONS_PER_COPY,
} from './domain/engine';
import type {
  AnalysisResult,
  Branch,
  DuplicateFatherAnalysis,
  LockMap,
  Query,
  SelectionIssueKind,
  SelectionValidity,
} from './domain/types';
import { createInitialState, loadSampleState, loadState, saveState, type AppState, type Notice } from './state';

export function mountApp(root: HTMLElement): void {
  let state: AppState = loadState();
  /**
   * 「作废明细」里按人物查双父的界面状态。
   * 放在闭包里而非存档里：改录、锁定生效或试锁退回都会重渲染，
   * 这里保留正在查的人物与正展开的那套命中选法。
   */
  let dupLookup: { person: string; expandedMask: number | null; open: boolean } = {
    person: '',
    expandedMask: null,
    open: false,
  };

  function persist(): void {
    saveState(state);
  }

  function setNotice(notice: Notice | undefined): void {
    state = { ...state, notice };
    render();
  }

  function updateBranch(branchId: string, fn: (b: Branch) => Branch): void {
    state = {
      ...state,
      branches: state.branches.map((b) => (b.id === branchId ? fn(b) : b)),
      notice: undefined,
    };
    persist();
    render();
  }

  function addBranch(): void {
    if (state.branches.length >= MAX_BRANCHES) return;
    state = { ...state, branches: [...state.branches, makeBranch(state.branches.length)], notice: undefined };
    persist();
    render();
  }

  function removeBranch(branchId: string): void {
    if (state.branches.length === 1) {
      setNotice({ kind: 'warn', text: '至少保留一支。' });
      return;
    }
    const locks = { ...state.locks };
    delete locks[branchId];
    state = {
      ...state,
      branches: state.branches.filter((b) => b.id !== branchId),
      locks,
      notice: undefined,
    };
    persist();
    render();
  }

  function changeLock(branchId: string, value: string): void {
    const nextLocks: LockMap = { ...state.locks };
    if (value === '') delete nextLocks[branchId];
    else nextLocks[branchId] = Number(value) === 1 ? 1 : 0;

    const result = applyLocks(state.branches, state.query, state.locks, nextLocks);
    if (!result.accepted) {
      // 锁定使所有选法作废：退回，保留原锁定与结论
      state = { ...state, notice: { kind: 'error', text: result.message ?? '锁定被退回。' } };
      persist();
      render();
      return;
    }
    state = { ...state, locks: result.locks, notice: undefined };
    persist();
    render();
  }

  function updateQuery(patch: Partial<Query>): void {
    state = { ...state, query: { ...state.query, ...patch }, notice: undefined };
    persist();
    render();
  }

  function resetAll(): void {
    state = createInitialState();
    persist();
    render();
  }

  function loadSample(): void {
    state = loadSampleState();
    persist();
    render();
  }

  function render(): void {
    const analysis = analyze(state.branches, state.query, state.locks);
    root.innerHTML = '';
    root.appendChild(renderHeader());

    const main = document.createElement('main');
    main.appendChild(renderEditorColumn());
    main.appendChild(renderResultColumn(analysis));
    root.appendChild(main);

    const footer = document.createElement('footer');
    footer.className = 'app-footer';
    footer.textContent = `上限 ${MAX_BRANCHES} 支 · 每份抄本 ${MAX_RELATIONS_PER_COPY} 条 · 合计最多 ${MAX_RELATIONS} 条 · 数据仅存于本机浏览器`;
    root.appendChild(footer);
  }

  function renderHeader(): HTMLElement {
    const header = document.createElement('header');
    header.className = 'app-header';
    const h1 = document.createElement('h1');
    h1.textContent = '核谱页 · 抄本父系核对';
    const p = document.createElement('p');
    p.textContent =
      '每支两份抄本整本二选一；同一人有两个不同父亲、或成为自己的祖先，该选法作废。填疑似祖先与后人编号，找出换抄本最少的两套选法；作废明细里可按人物追查双父记录。';
    header.append(h1, p);
    return header;
  }

  function renderEditorColumn(): HTMLElement {
    const col = document.createElement('section');
    const panel = document.createElement('div');
    panel.className = 'panel';

    const h2 = document.createElement('h2');
    h2.textContent = '一、录谱（人物编号填父子关系）';
    panel.appendChild(h2);

    const toolbar = document.createElement('div');
    toolbar.className = 'toolbar';
    const addBtn = document.createElement('button');
    addBtn.className = 'primary';
    addBtn.textContent = `＋ 增加一支（${state.branches.length}/${MAX_BRANCHES}）`;
    addBtn.disabled = state.branches.length >= MAX_BRANCHES;
    addBtn.addEventListener('click', addBranch);
    const sampleBtn = document.createElement('button');
    sampleBtn.textContent = '载入示例';
    sampleBtn.addEventListener('click', loadSample);
    const resetBtn = document.createElement('button');
    resetBtn.className = 'danger';
    resetBtn.textContent = '清空重录';
    resetBtn.addEventListener('click', resetAll);
    toolbar.append(addBtn, sampleBtn, resetBtn);
    panel.appendChild(toolbar);

    const entered = countEnteredRelations(state.branches);
    const countLine = document.createElement('div');
    countLine.className = 'summary-line';
    countLine.textContent = `已录 ${entered} 条关系（上限 ${MAX_RELATIONS} 条）。`;
    panel.appendChild(countLine);

    if (state.notice) {
      const notice = document.createElement('div');
      notice.className = `notice ${state.notice.kind === 'error' ? 'error' : state.notice.kind === 'warn' ? 'warn' : 'info'}`;
      notice.textContent = state.notice.text;
      panel.appendChild(notice);
    }

    state.branches.forEach((b, idx) => panel.appendChild(renderBranchCard(b, idx)));
    col.appendChild(panel);
    return col;
  }

  function renderBranchCard(b: Branch, idx: number): HTMLElement {
    const card = document.createElement('div');
    card.className = 'branch-card';

    const head = document.createElement('div');
    head.className = 'branch-head';

    const seq = document.createElement('span');
    seq.className = 'badge muted';
    seq.textContent = `第 ${idx + 1} 支`;

    const nameInput = document.createElement('input');
    nameInput.className = 'branch-name';
    nameInput.value = b.name;
    nameInput.addEventListener('input', () => {
      updateBranch(b.id, (bb) => ({ ...bb, name: nameInput.value }));
    });

    const lockGroup = document.createElement('label');
    lockGroup.className = 'lock-group';
    const lockLabel = document.createElement('span');
    lockLabel.textContent = '锁定抄本';
    const select = document.createElement('select');
    [
      { value: '', text: '不锁定' },
      { value: '0', text: '锁定 A' },
      { value: '1', text: '锁定 B' },
    ].forEach((opt) => {
      const o = document.createElement('option');
      o.value = opt.value;
      o.textContent = opt.text;
      select.appendChild(o);
    });
    const locked = state.locks[b.id];
    select.value = locked === undefined ? '' : String(locked);
    select.addEventListener('change', () => changeLock(b.id, select.value));
    lockGroup.append(lockLabel, select);

    const delBtn = document.createElement('button');
    delBtn.className = 'danger';
    delBtn.textContent = '删支';
    delBtn.addEventListener('click', () => removeBranch(b.id));

    head.append(seq, nameInput, lockGroup, delBtn);
    card.appendChild(head);

    const grid = document.createElement('div');
    grid.className = 'copy-grid';
    grid.appendChild(renderCopyBox(b, 0));
    grid.appendChild(renderCopyBox(b, 1));
    card.appendChild(grid);
    return card;
  }

  function renderCopyBox(b: Branch, copyIdx: 0 | 1): HTMLElement {
    const box = document.createElement('div');
    box.className = 'copy-box';
    const copy = copyIdx === 0 ? b.copyA : b.copyB;
    const copyName = copyIdx === 0 ? 'A' : 'B';

    const title = document.createElement('div');
    title.className = 'copy-title';
    title.textContent = copyIdx === 0 ? '抄本 A' : '抄本 B';
    const cnt = document.createElement('span');
    cnt.className = 'badge muted';
    cnt.textContent = `${copy.relations.length}/${MAX_RELATIONS_PER_COPY}`;
    title.appendChild(cnt);
    box.appendChild(title);

    copy.relations.forEach((r, ri) => {
      const row = document.createElement('div');
      row.className = 'rel-row';

      const fatherInput = document.createElement('input');
      fatherInput.placeholder = '父亲编号';
      fatherInput.value = r.father;
      fatherInput.setAttribute('aria-label', `${b.name} 抄本${copyName} 第${ri + 1}条父亲编号`);
      fatherInput.addEventListener('input', () => {
        updateBranch(b.id, (bb) => {
          const copy2 = copyIdx === 0 ? { ...bb.copyA } : { ...bb.copyB };
          copy2.relations = copy2.relations.map((x) => (x.id === r.id ? { ...x, father: fatherInput.value } : x));
          return copyIdx === 0 ? { ...bb, copyA: copy2 } : { ...bb, copyB: copy2 };
        });
      });

      const arrow = document.createElement('span');
      arrow.className = 'arrow';
      arrow.textContent = '→';

      const childInput = document.createElement('input');
      childInput.placeholder = '儿子编号';
      childInput.value = r.child;
      childInput.setAttribute('aria-label', `${b.name} 抄本${copyName} 第${ri + 1}条儿子编号`);
      childInput.addEventListener('input', () => {
        updateBranch(b.id, (bb) => {
          const copy2 = copyIdx === 0 ? { ...bb.copyA } : { ...bb.copyB };
          copy2.relations = copy2.relations.map((x) => (x.id === r.id ? { ...x, child: childInput.value } : x));
          return copyIdx === 0 ? { ...bb, copyA: copy2 } : { ...bb, copyB: copy2 };
        });
      });

      const removeBtn = document.createElement('button');
      removeBtn.className = 'remove';
      removeBtn.textContent = '×';
      removeBtn.title = '删除此条';
      removeBtn.addEventListener('click', () => {
        updateBranch(b.id, (bb) => {
          const copy2 = copyIdx === 0 ? { ...bb.copyA } : { ...bb.copyB };
          copy2.relations = copy2.relations.filter((x) => x.id !== r.id);
          if (copy2.relations.length === 0) copy2.relations = [makeRelation()];
          return copyIdx === 0 ? { ...bb, copyA: copy2 } : { ...bb, copyB: copy2 };
        });
      });

      row.append(fatherInput, arrow, childInput, removeBtn);
      box.appendChild(row);
    });

    if (copy.relations.length < MAX_RELATIONS_PER_COPY) {
      const addBtn = document.createElement('button');
      addBtn.className = 'add-rel';
      addBtn.textContent = '＋ 加一条';
      addBtn.addEventListener('click', () => {
        updateBranch(b.id, (bb) => {
          const copy2 = copyIdx === 0 ? { ...bb.copyA } : { ...bb.copyB };
          copy2.relations = [...copy2.relations, makeRelation()];
          return copyIdx === 0 ? { ...bb, copyA: copy2 } : { ...bb, copyB: copy2 };
        });
      });
      box.appendChild(addBtn);
    }
    return box;
  }

  function renderResultColumn(analysis: AnalysisResult): HTMLElement {
    const col = document.createElement('aside');
    const panel = document.createElement('div');
    panel.className = 'panel';

    const h2 = document.createElement('h2');
    h2.textContent = '二、核对父系';
    panel.appendChild(h2);

    panel.appendChild(renderQueryBox(analysis));
    panel.appendChild(document.createElement('hr'));
    panel.appendChild(renderAnalysis(analysis));

    col.appendChild(panel);
    return col;
  }

  function renderQueryBox(analysis: AnalysisResult): HTMLElement {
    const wrap = document.createElement('div');
    const row = document.createElement('div');
    row.className = 'query-row';

    const aInput = document.createElement('input');
    aInput.placeholder = '疑似祖先编号';
    aInput.value = state.query.ancestor;
    aInput.addEventListener('input', () => updateQuery({ ancestor: aInput.value }));

    const arrow = document.createElement('span');
    arrow.textContent = '父系链 →';
    arrow.style.color = 'var(--muted)';

    const dInput = document.createElement('input');
    dInput.placeholder = '疑似后人编号';
    dInput.value = state.query.descendant;
    dInput.addEventListener('input', () => updateQuery({ descendant: dInput.value }));

    row.append(aInput, arrow, dInput);
    wrap.appendChild(row);

    if (analysis.status === 'invalid-input' && analysis.inputErrors.length > 0) {
      const err = document.createElement('div');
      err.className = 'notice error';
      err.style.marginTop = '10px';
      err.textContent = analysis.inputErrors.join(' ');
      wrap.appendChild(err);
    }
    return wrap;
  }

  function renderAnalysis(analysis: AnalysisResult): HTMLElement {
    const wrap = document.createElement('div');

    const stats = document.createElement('div');
    stats.className = 'stat-row';
    const totalBadge = document.createElement('span');
    totalBadge.className = 'badge muted';
    totalBadge.textContent = `候选选法 ${analysis.totalSelections} 套`;
    const invalidBadge = document.createElement('span');
    invalidBadge.className = analysis.invalidCount > 0 ? 'badge red' : 'badge green';
    invalidBadge.textContent = `作废 ${analysis.invalidCount} 套`;
    const validBadge = document.createElement('span');
    validBadge.className = 'badge green';
    validBadge.textContent = `成立 ${analysis.validCount} 套`;
    stats.append(totalBadge, invalidBadge, validBadge);
    if (analysis.status !== 'empty' && analysis.status !== 'invalid-input') wrap.appendChild(stats);

    const lockCount = Object.keys(state.locks).length;
    if (lockCount > 0) {
      const lockLine = document.createElement('div');
      lockLine.className = 'summary-line';
      lockLine.textContent = `当前锁定 ${lockCount} 支，核对只在满足锁定的选法内进行。`;
      wrap.appendChild(lockLine);
    }

    switch (analysis.status) {
      case 'empty': {
        const n = document.createElement('div');
        n.className = 'notice info';
        n.textContent = '请先在左侧录入父子关系，或点击「载入示例」。';
        wrap.appendChild(n);
        break;
      }
      case 'invalid-input': {
        const n = document.createElement('div');
        n.className = 'notice error';
        n.textContent = analysis.inputErrors.length > 0
          ? analysis.inputErrors.join(' ')
          : '录入有误，请检查左侧标红项。';
        wrap.appendChild(n);
        // 录入有误时总览无法统计，但保留按人物查双父入口，避免改录途中丢掉正在看的明细
        wrap.appendChild(renderInvalidDetails(analysis));
        break;
      }
      case 'no-query': {
        const n = document.createElement('div');
        n.className = 'notice info';
        n.textContent = '关系无内部矛盾；请填写疑似祖先与后人编号，以核对父系能否连成。';
        wrap.appendChild(n);
        wrap.appendChild(renderInvalidDetails(analysis));
        break;
      }
      case 'conflict': {
        const n = document.createElement('div');
        n.className = 'notice error';
        n.textContent = '谱册冲突：当前锁定下所有选法都作废，无一套可用，请回头翻查抄本。';
        wrap.appendChild(n);
        if (analysis.conflictSample) {
          wrap.appendChild(renderSelectionCard(analysis.conflictSample, '作废示例', 'bad', undefined));
        }
        wrap.appendChild(renderInvalidDetails(analysis));
        break;
      }
      case 'single': {
        const n = document.createElement('div');
        n.className = 'notice info';
        if (analysis.connectable) {
          n.textContent = '只有一类成立：所有成立选法都能连成父系，仅列一套。';
          wrap.appendChild(n);
          wrap.appendChild(renderSelectionCard(analysis.connectable, '能连成父系的一套', 'good', analysis));
        } else {
          n.textContent = '只有一类成立：没有任何成立选法能连成该父系，仅列一套。';
          wrap.appendChild(n);
          wrap.appendChild(renderSelectionCard(analysis.nonConnectable!, '不能连成父系的一套', 'good', analysis));
        }
        wrap.appendChild(renderInvalidDetails(analysis));
        break;
      }
      case 'pair': {
        const n = document.createElement('div');
        n.className = 'notice info';
        n.textContent = `两类选法都存在。两套之间最少换 ${analysis.minChanges} 支抄本（第 ${analysis.changedBranches!.join('、')} 支），标黄的即被换掉的支。`;
        wrap.appendChild(n);
        wrap.appendChild(renderSelectionCard(analysis.connectable!, '能连成父系的一套', 'good', analysis));
        wrap.appendChild(renderSelectionCard(analysis.nonConnectable!, '不能连成父系的一套', 'bad', analysis));
        wrap.appendChild(renderInvalidDetails(analysis));
        break;
      }
    }
    return wrap;
  }

  function renderSelectionCard(sel: SelectionValidity, title: string, kind: 'good' | 'bad', analysis?: AnalysisResult): HTMLElement {
    const card = document.createElement('div');
    card.className = `sel-card ${kind}`;

    const h3 = document.createElement('h3');
    const badge = document.createElement('span');
    badge.className = sel.ok ? 'badge green' : 'badge red';
    badge.textContent = sel.ok ? '关系成立' : '选法作废';
    h3.textContent = title;
    h3.appendChild(badge);
    card.appendChild(h3);

    const chips = document.createElement('div');
    chips.className = 'choice-list';
    state.branches.forEach((_, i) => {
      const bit = (sel.mask >> i) & 1;
      const chip = document.createElement('span');
      const swapped = analysis?.changedBranches?.includes(i + 1) ?? false;
      chip.className = `choice-chip${swapped ? ' swapped' : ''}`;
      chip.textContent = `${i + 1}:${bit === 0 ? 'A' : 'B'}`;
      chips.appendChild(chip);
    });
    card.appendChild(chips);

    if (!sel.ok) {
      const ul = document.createElement('ul');
      ul.className = 'reason-list';
      sel.reasons.forEach((reason) => {
        const li = document.createElement('li');
        li.textContent = reason;
        ul.appendChild(li);
      });
      card.appendChild(ul);
    } else if (analysis?.chain && sel === analysis.connectable) {
      const chain = document.createElement('div');
      chain.className = 'chain-box';
      chain.textContent = `父系链：${analysis.chain.map((s) => `${s.father} → ${s.child}`).join('，')}`;
      card.appendChild(chain);
    }
    return card;
  }

  const ISSUE_LABEL: Record<SelectionIssueKind, string> = {
    'duplicate-father': '双父',
    cycle: '成环',
  };

  /**
   * 总览里的作废明细：
   * - 只留精简结果（选法掩码 + 原因类别），不再逐套留存关系图与完整原因；
   * - 顶部提供按人物查双父的定向核对入口。
   */
  function renderInvalidDetails(analysis: AnalysisResult): HTMLElement {
    const details = document.createElement('details');
    details.className = 'invalid-detail';
    details.open = dupLookup.open;
    details.addEventListener('toggle', () => {
      dupLookup = { ...dupLookup, open: details.open };
    });
    const summary = document.createElement('summary');
    summary.textContent = `查看作废明细（${analysis.invalidCount} 套，前 ${analysis.invalidSamples.length} 套精简结果）`;
    details.appendChild(summary);

    const dup = analyzeDuplicateFather(state.branches, state.locks, dupLookup.person);
    dupHost = document.createElement('div');
    dupHost.className = 'dup-host';
    dupHost.appendChild(renderDuplicateFatherBox(dup));
    details.appendChild(dupHost);

    if (analysis.status === 'invalid-input') {
      const p = document.createElement('div');
      p.className = 'summary-line';
      p.textContent = '录入有误，暂无法统计作废选法；修正后再查。';
      details.appendChild(p);
      return details;
    }

    if (analysis.invalidSamples.length === 0) {
      const p = document.createElement('div');
      p.className = 'summary-line';
      p.textContent = '当前锁定下没有作废选法。';
      details.appendChild(p);
      return details;
    }

    const list = document.createElement('div');
    list.className = 'invalid-summary-list';
    analysis.invalidSamples.forEach((sample) => {
      const row = document.createElement('div');
      row.className = 'invalid-summary-row';
      const mask = document.createElement('span');
      mask.className = 'invalid-mask';
      mask.textContent = maskText(sample.mask);
      const kinds = document.createElement('span');
      kinds.className = 'invalid-kinds';
      kinds.textContent = sample.kinds.map((k) => ISSUE_LABEL[k]).join(' · ');
      row.append(mask, kinds);
      list.appendChild(row);
    });
    details.appendChild(list);
    return details;
  }

  /** 「按人物查双父」的挂载点：换人物时只重绘这一块，不重算总览与最少换本 */
  let dupHost: HTMLElement | null = null;

  /** 只重绘按人物查双父这一块，保留总览与正展开的明细 */
  function refreshDuplicateFatherBox(focusInput = false): void {
    if (!dupHost) return;
    dupHost.innerHTML = '';
    const dup = analyzeDuplicateFather(state.branches, state.locks, dupLookup.person);
    dupHost.appendChild(renderDuplicateFatherBox(dup));
    if (focusInput) {
      const input = dupHost.querySelector<HTMLInputElement>('input[aria-label="按人物查双父的人物编号"]');
      if (input) {
        input.focus();
        const end = input.value.length;
        input.setSelectionRange(end, end);
      }
    }
  }

  /** 按人物查双父：输入编号，查当前锁定下哪些选法给了此人两个或更多不同父亲 */
  function renderDuplicateFatherBox(dup: DuplicateFatherAnalysis): HTMLElement {
    const box = document.createElement('div');
    box.className = 'dup-box';

    const title = document.createElement('div');
    title.className = 'dup-title';
    title.textContent = '按人物查双父';
    box.appendChild(title);

    const row = document.createElement('div');
    row.className = 'dup-row';
    const input = document.createElement('input');
    input.placeholder = '人物编号';
    input.value = dupLookup.person;
    input.setAttribute('aria-label', '按人物查双父的人物编号');
    input.addEventListener('input', () => {
      dupLookup = { person: input.value, expandedMask: null, open: dupLookup.open };
      refreshDuplicateFatherBox(true);
    });
    row.appendChild(input);

    const clearBtn = document.createElement('button');
    clearBtn.className = 'dup-clear';
    clearBtn.textContent = '清除';
    clearBtn.addEventListener('click', () => {
      dupLookup = { person: '', expandedMask: null, open: dupLookup.open };
      refreshDuplicateFatherBox(true);
    });
    row.appendChild(clearBtn);
    box.appendChild(row);

    switch (dup.status) {
      case 'empty': {
        const n = document.createElement('div');
        n.className = 'summary-line';
        n.textContent = '先录入关系，再按人物追查双父记录。';
        box.appendChild(n);
        break;
      }
      case 'invalid-input': {
        const n = document.createElement('div');
        n.className = 'notice error';
        n.textContent = dup.inputErrors.join(' ');
        box.appendChild(n);
        break;
      }
      case 'no-person': {
        const n = document.createElement('div');
        n.className = 'summary-line';
        n.textContent = '填写人物编号，查当前锁定下哪些选法给了这个人两个或更多不同父亲。';
        box.appendChild(n);
        break;
      }
      case 'none': {
        const n = document.createElement('div');
        n.className = 'notice info';
        n.textContent = `人物 ${dup.person}：当前锁定下 ${dup.totalSelections} 套选法均未出现两个不同父亲。`;
        box.appendChild(n);
        break;
      }
      case 'found': {
        const n = document.createElement('div');
        n.className = 'notice info';
        n.textContent =
          `人物 ${dup.person}：当前锁定下 ${dup.totalSelections} 套选法中有 ${dup.hitCount} 套给了两个或更多不同父亲` +
          `（同一选法只计一次），下列前 ${dup.hits.length} 套按原枚举顺序排列。`;
        box.appendChild(n);

        if (dup.hiddenHitCount > 0) {
          const more = document.createElement('div');
          more.className = 'summary-line';
          more.textContent = `另有 ${dup.hiddenHitCount} 套命中未列出。`;
          box.appendChild(more);
        }

        dup.hits.forEach((mask, i) => {
          box.appendChild(renderDuplicateHit(mask, dup.hitDetails[i], dupLookup.expandedMask === mask));
        });
        break;
      }
    }
    return box;
  }

  function renderDuplicateHit(
    mask: number,
    detail: DuplicateFatherAnalysis['hitDetails'][number],
    expanded: boolean,
  ): HTMLElement {
    const card = document.createElement('div');
    card.className = 'dup-card';

    const head = document.createElement('button');
    head.className = 'dup-head';
    head.setAttribute('aria-expanded', String(expanded));
    const maskEl = document.createElement('span');
    maskEl.className = 'invalid-mask';
    maskEl.textContent = maskText(mask);
    const info = document.createElement('span');
    info.className = 'dup-head-info';
    info.textContent = `选法 ${maskEl.textContent} · ${detail.distinctFatherCount} 个不同父亲${expanded ? ' ▾' : ' ▸'}`;
    head.append(maskEl, info);
    head.addEventListener('click', () => {
      dupLookup = { ...dupLookup, expandedMask: expanded ? null : mask };
      refreshDuplicateFatherBox();
    });
    card.appendChild(head);

    if (!expanded) return card;

    const list = document.createElement('div');
    list.className = 'dup-father-list';
    detail.fathers.forEach((father) => {
      const item = document.createElement('div');
      item.className = 'dup-father';
      const name = document.createElement('div');
      name.className = 'dup-father-name';
      name.textContent = `父亲 ${father.father}`;
      item.appendChild(name);

      const sources = document.createElement('ul');
      sources.className = 'dup-source-list';
      father.sources.forEach((src) => {
        const li = document.createElement('li');
        li.textContent = `第 ${src.branchIndex} 支（${src.branchName}）· 抄本 ${src.copy === 0 ? 'A' : 'B'} · 第 ${src.row} 条`;
        sources.appendChild(li);
      });
      item.appendChild(sources);
      list.appendChild(item);
    });
    card.appendChild(list);
    return card;
  }

  function maskText(mask: number): string {
    return state.branches.map((_, i) => `${i + 1}:${((mask >> i) & 1) === 0 ? 'A' : 'B'}`).join(' ');
  }

  render();
}
