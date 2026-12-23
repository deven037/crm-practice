/**
 * What a module's ToolBox button opens (Setup design, Modules & fields › ToolBox): the module's page
 * layouts, then the Setup screens filtered to the module. Some modules add their own settings first.
 */
import { isIn } from '../../modules';

export interface ToolBoxLink { label: string; to: string }

export function toolboxLinks(module: string, extra: ToolBoxLink[] = [], opts: { layouts?: boolean; fields?: boolean } = {}): ToolBoxLink[] {
  const { layouts = true, fields = true } = opts;
  return [
    ...extra,
    ...(layouts ? [{ label: 'Customise page layout', to: `/setup/layouts/${module}` }] : []),
    ...(fields ? [{ label: 'Fields', to: `/setup/fields/${module}` }] : []),
    { label: 'Picklists & stages', to: '/setup/picklists' },
    ...(fields ? [{ label: 'Rules', to: `/setup/rules/${module}` }] : []),
    { label: 'Import', to: isIn('import', module) ? `/setup/import?module=${module}` : '/setup/import' },
    { label: 'Who can do what', to: '/setup/access' },
  ];
}
