/**
 * 核谱领域模型
 *
 * 一支（branch）有两份抄本（A/B），编谱人对每支整本二选一。
 * 每条关系用人物编号记录：父亲编号 -> 儿子编号。
 * 一份选法（selection）对每支选定一份抄本，bit 0 表示 A、bit 1 表示 B。
 */

/** 一条父子关系：father 是 child 的父亲 */
export interface Relation {
  id: string;
  father: string;
  child: string;
}

/** 一份抄本（最多 10 条关系，12 支 × 2 份 × 10 = 240 条上限） */
export interface Copy {
  relations: Relation[];
}

export interface Branch {
  id: string;
  name: string;
  copyA: Copy;
  copyB: Copy;
}

/** 对某支的锁定；不锁定则不出现在 map 中 */
export type LockMap = Record<string, 0 | 1>;

/** 编谱人填写的核对目标：疑似祖先 -> 疑似后人 */
export interface Query {
  ancestor: string;
  descendant: string;
}

export interface ValidationResult {
  ok: boolean;
  errors: string[];
}

/** 一条关系的出处：第几支、抄本 A/B、第几条 */
export interface CopyRef {
  branchIndex: number;
  branchName: string;
  copy: 0 | 1;
  row: number;
}

/** 双父命中里的一份父亲记录（重复抄录也各列一条） */
export interface FatherHit {
  father: string;
  /** 该关系所在支 / 抄本 / 行号的原文出处，按选法原枚举顺序 */
  sources: CopyRef[];
}

/** 某人物在一份选法里出现两个及以上不同父亲 */
export interface DuplicateFatherHit {
  /** 该套选法的位掩码（按原枚举顺序） */
  mask: number;
  person: string;
  fathers: FatherHit[];
  distinctFatherCount: number;
}

/** 作废原因类别 */
export type SelectionIssueKind = 'duplicate-father' | 'cycle';

export interface SelectionIssue {
  kind: SelectionIssueKind;
  /** 可读的完整说明 */
  detail: string;
}

/** 一份选法（按 branch 顺序的位掩码）的核对结论 */
export interface SelectionValidity {
  mask: number;
  ok: boolean;
  /** 作废原因，ok 为 false 时给出，供编谱人判断为何该选法不通 */
  reasons: string[];
  /** 作废原因的结构化类别，供总览做精简展示 */
  issues: SelectionIssue[];
  /** 合并后的 父亲->儿子 列表（按支顺序） */
  relations: Relation[];
  /** child -> father 映射，ok 时每个 child 至多一个父亲 */
  parentMap: Map<string, string>;
}

/** 作废选法的精简结论：只留掩码与原因类别，不留关系图和完整原因 */
export interface InvalidSummary {
  mask: number;
  kinds: SelectionIssueKind[];
}

/** 按人物查双父的核对结论（只判双父，不算最少换本） */
export interface DuplicateFatherAnalysis {
  status: 'empty' | 'invalid-input' | 'no-person' | 'found' | 'none';
  inputErrors: string[];
  /** 已填的人物编号（去空格） */
  person: string;
  totalSelections: number;
  /** 命中选法总数（同一选法只计一次） */
  hitCount: number;
  /** 命中选法的位掩码，按掩码从小到大即原枚举顺序，最多前 10 套 */
  hits: number[];
  /** 每套命中选法里该人物的全部父亲及出处，与 hits 一一对应 */
  hitDetails: DuplicateFatherHit[];
  /** 未进入前 10 的命中选法数 */
  hiddenHitCount: number;
}

export interface ChainStep {
  father: string;
  child: string;
}

export interface AnalysisResult {
  /** 总状态机，驱动界面提示 */
  status:
    | 'empty' // 还没有录入任何关系
    | 'invalid-input' // 录入数据本身有缺项等问题
    | 'no-query' // 数据可用，但核对目标未填全
    | 'conflict' // 谱册冲突：所有选法都作废
    | 'single' // 只有一类成立：只列一套
    | 'pair'; // 两类都有：列两套，且换抄本数最少

  inputErrors: string[];
  totalSelections: number;
  invalidCount: number;
  /** 成立（父系无矛盾）的选法数 */
  validCount: number;
  /** 作废选法精简结论，仅前 10 套，用于总览（不再逐套留存关系图与完整原因） */
  invalidSamples: InvalidSummary[];
  /** status 为 conflict 时，取一套作废选法给出原因 */
  conflictSample?: SelectionValidity;
  /** 能连成父系的一套（single / pair） */
  connectable?: SelectionValidity;
  /** 不能连成父系的一套（single / pair） */
  nonConnectable?: SelectionValidity;
  /** 两套之间需要换抄本的支（1 起支序），pair 时有值 */
  changedBranches?: number[];
  /** 最少换抄本数，pair 时有值 */
  minChanges?: number;
  /** 能连成时的父系链（祖先到后人） */
  chain?: ChainStep[];
  query: Query;
}

/** 一次锁定尝试的结果 */
export interface LockAttemptResult {
  accepted: boolean;
  /** 被退回时的说明 */
  message?: string;
  locks: LockMap;
  analysis: AnalysisResult;
}
