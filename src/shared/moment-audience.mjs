// @ts-check
/** @typedef {Pick<import('./chat-types.js').ContactDirectory,'departments'|'assignments'>} Structure */
/** @param {Structure} directory */
export function departmentPaths({ departments, assignments }) {
  const parents = new Map(departments.map(d => [d.id, d.parentId]))
  /** @type {Map<number,number[]>} */
  const paths = new Map()
  /** @param {number} member */
  return member => {
    const start = assignments[member]
    if (!start) return []
    const cached = paths.get(start)
    if (cached) return cached
    const path = []
    for (let id = start; id && path.length < departments.length; id = parents.get(id) ?? 0) path.push(id)
    paths.set(start, path)
    return path
  }
}

/** @param {Structure & {friends:number[],root:number,groups?:{id:string,members:number[]}[]}} directory
 * @param {{visibility:string, friends?:number[], departments?:number[], groups?:string[]}} scope @param {number} actor */
export function audienceMembers(directory, scope, actor) {
  const path = departmentPaths(directory)
  const preset = scope.visibility === 'default'
  const people = new Set(preset ? directory.friends : scope.friends)
  if (!preset && scope.groups?.length) {
    const groups = new Set(scope.groups)
    for (const group of directory.groups ?? []) {
      if (groups.has(group.id)) for (const member of group.members) people.add(member)
    }
  }
  const selected = new Set(preset ? [directory.root] : scope.departments)
  for (const member of Object.keys(directory.assignments).map(Number)) {
    if (path(member).some(id => selected.has(id))) people.add(member)
  }
  people.delete(actor)
  return people
}
