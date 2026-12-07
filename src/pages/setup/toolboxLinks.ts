/**
 * What a module's ToolBox button opens (Setup design, Modules & fields › ToolBox): the module's page
 * layouts, then the Setup screens filtered to the module. Some modules add their own settings first.
 */
export interface ToolBoxLink { label: string; to: string }

const IMPORTABLE = ['leads', 'contacts', 'accounts', 'products'];

export function toolboxLinks(module: string, extra: ToolBoxLink[] = [], opts: { layouts?: boolean; fields?: boolean } = {}): ToolBoxLink[] {
  const { layouts = true, fields = true } = opts;
  return [
    ...extra,
    ...(layouts ? [{ label: 'Customise page layout', to: `/setup/layouts/${module}` }] : []),
    ...(fields ? [{ label: 'Fields', to: `/setup/fields/${module}` }] : []),
    { label: 'Picklists & stages', to: '/setup/picklists' },
    ...(fields ? [{ label: 'Rules', to: `/setup/rules?module=${module}` }] : []),
    { label: 'Import', to: IMPORTABLE.includes(module) ? `/setup/import?module=${module}` : '/setup/import' },
    { label: 'Who can do what', to: '/setup/access' },
  ];
}
