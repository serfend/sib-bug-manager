export type IssueAction = keyof typeof import('./permissions.mjs').issueActions
export type IssueLimit = 'reported' | 'assigned' | 'related' | 'none'
export type IssueRules = Partial<Record<IssueAction, IssueLimit>>
export type RolePermission = IssueAction | 'testPlan' | 'baseline' | 'testLibrary' | 'chat'
export type RolePermissions = Partial<Record<RolePermission, 'all' | 'reported' | 'none'>>
export interface RoleDefinition {
  id: string
  name: string
  parentId: string | null
  permissions: RolePermissions
  description: string
}
export interface Member {
  id: number
  name: string
  login?: string
  avatar?: string
  role: string
  roleName?: string
  rolePermissions?: RolePermissions
  projects?: number[]
  readOnly?: Record<number, 'issues' | 'tests' | 'all'>
  issueRules?: Record<number, IssueRules>
  workspace?: boolean
  // Session capability, never taken from a client mutation.
  founder?: true
  canAddProductModel?: true
  // Only on the signed-in member. No project metadata for independently shared libraries.
  libraryShares?: LibraryShare[]
}
type PlanKey = (typeof import('./verification-plan.mjs').planFields)[number]['key']
export type PlanFields = Record<'name' | 'steps' | 'expected' | 'conclusion', string>
  & Partial<Record<PlanKey, string>>
  & { productModel?: string }
export type ArchivedPlan = PlanFields & { version: number; basedOn?: number }
export interface Activity {
  fromState?: number
  toState?: number
  assignedTo?: number
  assignedIds?: number[]
  // assignedIds only identifies new recipients; handovers also record who stayed.
  flowOwners?: number[]
  flowDepartment?: string
  flowNote?: string
  wake?: { day: number; recipients: number[] }
  user: number
  time: number
  text?: string
  action?: string
  archivedPlan?: ArchivedPlan
}
// Omitted choices are unspecified. In an edit the whole object is replaced; {} clears it.
export type SampleChange = {
  verification?: 'inVivo' | 'inVitro' | 'both'
} & ({ changed: true; content: string } | { changed?: false; content?: never })

export type TraceKey = keyof typeof import('./product-trace.mjs').traceLabels
export type SamplePart = (typeof import('./product-trace.mjs').sampleParts)[number]
// Replace type and parts together on edit; {} clears both.
export type Production = {
  type?: (typeof import('./product-trace.mjs').productionTypes)[number]
  parts?: SamplePart[]
}
export type ProductTrace = Partial<Record<TraceKey, string>> & { production?: Production }

export type TestLink = { planId: number; caseId?: number; run?: number }
export type CaseStep = { description: string; expected: string }
export type StepResult = { actual: string; result: number }
export type LibraryFields = {
  code: string
  title: string
  module: string
  precondition: string
  notes: string
  steps: CaseStep[]
  caseType: string
  importance: number
  automated: boolean
  maintainer: number
}
export type LibraryVersion = LibraryFields & { id: number; version: number; author: number; updated: number }
export type LibraryAccess = 'none' | 'read' | 'maintain'
export type LibraryPolicy = { rev: number; grants: Record<number, LibraryAccess> }
export type LibraryShare = { id: number; access: Exclude<LibraryAccess, 'none'>; libraryRev?: number }
export type LibrarySearch = { q: string; current?: number; page: number }
export type LibraryHit = Pick<LibraryVersion, 'id' | 'code' | 'title' | 'version' | 'updated'> & { project: number }
export type LibraryResults = { items: LibraryHit[]; more: boolean }
export type CaseDecision = {
  sourceId: number; result: '通过' | '驳回'; comment: string; time: number; user: number
}
export type TestBaseline = {
  id: number; rev: number; name: string; description: string; planId: number; planName: string
  owner: number; reviewer: number; created: number; completed?: number
  items: LibraryVersion[]; decisions: CaseDecision[]
  references?: Pick<CaseDecision, 'sourceId' | 'result' | 'comment'>[]
}
export type TestDataModule = 'plans' | 'library' | 'baselines'
export type TestDataFile =
  { format: 'sibtrack.test-data'; version: 1 } & (
    | { module: 'plans'; items: (TestPlan & { targetVersionName?: string })[] }
    | { module: 'library'; items: LibraryFields[] }
    | { module: 'baselines'; items: TestBaseline[] }
  )
export type TestImport = { project: number; data: TestDataFile; revision?: string }
export type TestPreview = {
  revision: string; plans: number; library: number; baselines: number; runs: number; reused: number
  skipped: string[]; warnings: string[]; planId?: number; baselineId?: number
}
export type LibraryQuery = {
  revision?: number
  project: number; id?: number; q: string; module: string; children: boolean; page: number; size: number
}
export type LibraryPage = { items: LibraryVersion[]; total: number; modules: string[]; page: number }
export type CaseFields = {
  code: string
  title: string
  module: string
  // On edit, omitted values are preserved; null clears the field.
  assignee?: number | null
  priority?: number | null
}
export type CaseRun = {
  imported?: true
  version?: number
  stepResults?: StepResult[]
  result: number
  executor: number
  executed: number
  note?: string
  legacy?: boolean
}
export type TestCase = CaseFields & {
  id: number
  source?: LibraryVersion
  result: number
  executor?: number
  executed?: number
  history?: CaseRun[]
}
export type TestPlanDetails = {
  body?: string
  category: '普通测试' | '迭代测试' | '发布测试'
  // Same index as Issue.version. Omit to preserve on edit; null explicitly unbinds.
  targetVersion?: number | null
  owner: number
  startDate: string
  dueDate: string
  actualEnd: string
  summary: string
  state: '未开始' | '进行中' | '已完成'
}
export type TestPlan = { id: number; name: string; rev: number; cases: TestCase[]; details?: TestPlanDetails }
export type DefectKey = keyof typeof import('./defect-fields.mjs').defectLabels
export type DefectFields = Partial<Record<DefectKey, string>> & {
  tester?: number
  department?: string
  transferDepartment?: string
  affiliation?: string
  testLink?: TestLink | null
  testLinks?: TestLink[] | null
}
export type WorkflowKey = 'legacy' | 'scrum' | 'kanban' | 'waterfall' | 'hybrid'
export type Suspension = { since: number; pending: number[]; sent: number[]; next?: number }
export interface Issue extends DefectFields, ProductTrace {
  suspension?: Suspension
  sourceIds?: number[]
  duplicateOf?: number
  duplicateSources?: number[]
  workflow?: WorkflowKey
  defectProfile?: 'gsx'
  id: number
  project: number
  title: string
  description: string
  sampleChange?: SampleChange
  // Keep the first ID in the legacy column. Only multiple owners need the extension.
  owner: number
  owners?: number[]
  reporter: number
  state: number
  priority: number
  module: number
  version: number
  productModel?: string
  environment: number
  tags: number[]
  followers: number[]
  updated: number
  created: number
  history: Activity[]
  rev: number
  planVersion?: number
}
export type Draft = DefectFields & ProductTrace & Pick<
  Issue,
  'title' | 'description' | 'owner' | 'owners' | 'priority' | 'module' | 'version' | 'productModel' | 'environment' | 'tags' | 'sampleChange'
>
export type TagFields = { name: string; color: string; description: string; parentId?: number }
export type IssueTag = TagFields & { id: number; archived?: true }
export type TagCatalog = { rev: number; items: IssueTag[] }
export type ProductModelProfile = {
  rev: number
  alias: string
  icon: typeof import('./product-model.mjs').modelIcons[number] | { png: string } | null
  tags: string[]
  description: string
  enabled: boolean
  hidden: boolean
}
export type ProjectVersion = { name: string; archived?: true }
export type VersionCatalog = { rev: number; defaultId: number; items: ProjectVersion[] }
export type FaultItem = { id: number; name: string; groupId?: number }
export type FaultPreset = {
  id: number; name: string; parentId?: number
  items: FaultItem[]
  // Inherited IDs stay stable when the source is renamed. Null hides an inherited item.
  overrides: { id: number; name: string | null }[]
}
export type FaultCatalog = { rev: number; presets: FaultPreset[]; assignments: Record<number, number> }
export type FaultChange = { kind: 'fault'; rev: number } & (
  | { action: 'preset'; presetId?: number; name: string; parentId?: number }
  | { action: 'removePreset'; presetId: number }
  | { action: 'save'; presetId: number; id?: number; name: string; groupId?: number }
  | { action: 'remove' | 'restore'; presetId: number; id: number }
  | { action: 'apply'; presetId: number; projectIds: number[] }
)
export type SourceType = 'design' | 'complaint'
export type SourceFields = {
  title: string; reference: string; subject: string; date: string; detail: string
  owner: number; status: '待处理' | '跟进中' | '已完成'
}
export type DefectSource = SourceFields & {
  id: number; type: SourceType; rev: number; reporter: number; created: number; updated: number
  transitions?: { time: number; from: SourceFields['status']; to: SourceFields['status'] }[]
}
export type KnowledgeNote = { id: number; title: string; detail: string; updated: number; editor: number }
export type Project = {
  knowledge?: { rev: number; items: KnowledgeNote[] }
  defectSources?: DefectSource[]
  tagCatalog?: TagCatalog
  versionCatalog?: VersionCatalog
  id: number; name: string; parentId?: number; workflow?: WorkflowKey; testPlans?: TestPlan[]; libraryRev?: number
  productModels?: string[]
  productModelProfiles?: Record<string, ProductModelProfile>
  libraryPolicy?: LibraryPolicy
  libraryAccess?: LibraryAccess
  defectProfile?: 'gsx'
  baselines?: TestBaseline[]
}
export type MenuEntry = { key: string; parent: string; label?: string; hidden?: boolean; disabled?: boolean; url?: string }
export type MenuCatalog = { rev: number; items: MenuEntry[] }
export type TransferMatch = { module?: number; priority?: number; category?: string; keyword?: string }
export type TransferPreset = {
  id: number
  name: string
  department?: string
  recipients: number[]
  enabled: boolean
  match?: TransferMatch
}
export type MenuAction =
  | { action: 'save'; key?: string; label: string; parent?: string; url?: string }
  | { action: 'move'; key: string; direction: -1 | 1 }
  | { action: 'visibility'; key: string; hidden: boolean }
  | { action: 'disable'; key: string; disabled: boolean }
  | { action: 'recover' }
  | { action: 'delete'; key: string }
  | { action: 'reset' }
export interface Workspace {
  menuCatalog?: MenuCatalog
  roleCatalog?: RoleDefinition[]
  actor: number
  faultCatalog?: FaultCatalog
  issues: Issue[]
  members: Member[]
  projects: Project[]
  seen: Record<number, number | undefined>
}

export type IssueFields = Partial<Draft & Pick<Issue, 'state'>> & {
  sourceLink?: { project: number; id: number; action: 'link' | 'unlink' }
}
type Target = Pick<Issue, 'id'> & Partial<Pick<Issue, 'rev'>>
export type Change =
  | { kind: 'knowledge'; action: 'save'; id?: number; rev: number; title: string; detail: string }
  | { kind: 'knowledge'; action: 'remove'; id: number; rev: number }
  | { kind: 'defectSource'; action: 'create'; type: SourceType; fields: SourceFields }
  | { kind: 'defectSource'; action: 'edit'; id: number; rev: number; fields: SourceFields }
  | ({ kind: 'menu'; rev: number } & MenuAction)
  | FaultChange
  | { kind: 'version'; action: 'save'; rev: number; id?: number; name: string }
  | { kind: 'version'; action: 'archive' | 'restore' | 'default'; rev: number; id: number }
  | { kind: 'tag'; action: 'save'; rev: number; id?: number; fields: TagFields }
  | { kind: 'tag'; action: 'archive' | 'restore'; rev: number; id: number }
  | { kind: 'addProductModel'; name: string; profile?: ProductModelProfile }
  | { kind: 'manageProductModel'; action: 'edit'; name: string; previous: string; profile: ProductModelProfile }
  | { kind: 'manageProductModel'; action: 'rename'; name: string; previous: string }
  | { kind: 'manageProductModel'; action: 'remove'; previous: string; rev?: number }
  | { kind: 'baseline'; action: 'freeze'; planId: number; rev: number; name: string; description: string; reviewer: number }
  | { kind: 'baseline'; action: 'decide'; baselineId: number; rev: number; sourceId: number;
      result: '通过' | '驳回'; comment: string }
  | { kind: 'baseline'; action: 'complete'; baselineId: number; rev: number }
  | { kind: 'baseline'; action: 'plan'; baselineId: number; rev: number; name: string }
  | { kind: 'testLibrary'; action: 'access'; project?: number; member: number; access: LibraryAccess | 'inherit'; rev: number }
  | { kind: 'testLibrary'; action: 'save'; project?: number; id?: number; version?: number; fields: LibraryFields }
  | { kind: 'testLibrary'; action: 'plan'; planId: number; rev: number; items: { id: number; version: number }[] }
  | { kind: 'testPlan'; action: 'create'; name: string; details?: TestPlanDetails }
  | ({ kind: 'testPlan'; planId: number; rev: number } & (
      | { action: 'settings'; name: string; details: TestPlanDetails }
      | { action: 'copy'; name: string; details: TestPlanDetails }
      | { action: 'rename'; name: string }
      | { action: 'saveCase'; caseId?: number; fields: CaseFields }
      | { action: 'execute'; caseId: number; result: number; note?: string; stepResults?: StepResult[] }
      | { action: 'bulk'; caseIds: number[]; patch: {
          assignee?: number | null; priority?: number | null; result?: number; note?: string
        } }
    ))
  | { kind: 'create'; fields: IssueFields & Pick<Issue, 'title'> }
  | { kind: 'edit'; targets: Required<Target>[]; fields: IssueFields; flowNote?: string; reminderDays?: number[] }
  | { kind: 'duplicate'; action: 'merge' | 'undo'; targets: [source: Required<Target>, primary: Required<Target>] }
  | { kind: 'archivePlan'; targets: Required<Target>[]; plan: PlanFields; basedOn?: number }
  | { kind: 'watch'; targets: Target[]; watch: boolean }
  | { kind: 'comment'; targets: Target[]; text: string }
  | { kind: 'project'; name: string; parentId?: number | null; workflow?: WorkflowKey; defectProfile?: 'gsx' }
  // Omitting parentId leaves the hierarchy alone; null moves the project to the root.
  | { kind: 'rename'; name: string; baseName?: string; parentId?: number | null; baseParentId?: number | null }
  | { kind: 'seen'; through?: number }
