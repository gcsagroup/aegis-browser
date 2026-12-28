/** Public picker metadata. Bodies, local paths and provider locators stay in Host. */
export interface SkillChoice { readonly name: string; readonly description: string }
export function parseSkillChoices(value: unknown): readonly SkillChoice[] {
  if (!Array.isArray(value) || value.length > 64) throw new Error('技能目录无效。');
  const names = new Set<string>();
  return value.map(row => {
    if (!row || typeof row !== 'object' || Object.keys(row).some(key => !['name', 'description'].includes(key))
      || typeof row.name !== 'string' || row.name.length > 80 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(row.name)
      || names.has(row.name) || typeof row.description !== 'string' || row.description.length > 500) throw new Error('技能目录无效。');
    names.add(row.name); return { name: row.name, description: row.description };
  });
}
