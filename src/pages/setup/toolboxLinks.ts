/**
 * What a module's ToolBox button opens (Setup design, Modules & fields › ToolBox): the module's page
 * layouts, then the Setup screens filtered to the module. Some modules add their own settings first.
 */
import { isIn } from '../../modules';
import { TOOLS, ownModule } from '../../ownModule';

export interface ToolBoxLink {
  label: string;
  to: string;
  /** An address outside the app: opens in a new tab, for everyone. */
  out?: boolean;
}

/** A module the bank made: what was ticked in the builder, then its own links. */
export function ownToolboxLinks(key: string): ToolBoxLink[] {
  const m = ownModule(key);
  if (!m?.cfg.toolbox) return [];
  const to: Record<string, string> = {
    settings: `/setup/modules/${key}`, layouts: `/setup/layouts/${key}`, fields: `/setup/fields/${key}`, picklists: '/setup/picklists',
    rules: `/setup/rules/${key}`, import: `/setup/import?module=${key}`, access: '/setup/access',
  };
  return [...TOOLS.filter(([k]) => m.cfg.tools[k]).map(([k, label]) => ({ label, to: to[k] })), ...m.cfg.links.map((l) => ({ label: l.label, to: l.url, out: true }))];
}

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
