export function archiveInput(id, rev, actor) {
  return {
    kind: 'archivePlan', ...(actor && { actor }), targets: [{ id, rev }],
    plan: { name: '回归验证', steps: '按复现步骤重测并核对结果' },
  }
}
