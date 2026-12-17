import { FileText, Image as ImageIcon, Lock } from 'lucide-react';
import { classNames } from '../../utils';
import { DocCategory, extOf, groupOf, isImageKind, kindOf, whoOpens } from './docLogic';

/** Small pieces the Documents card, the preview and Setup share. */

export function CatPill({ c }: { c: DocCategory | undefined }) {
  if (!c) return null;
  return (
    <span className={classNames('dk-pill', c.restricted && 'lk')} title={c.restricted ? `Only ${whoOpens(c)}` : undefined}>
      {c.restricted ? <Lock size={11} aria-hidden="true" /> : <i aria-hidden="true" />}
      {c.name}
    </span>
  );
}

export function DocThumb({ name, locked }: { name?: string; locked?: boolean }) {
  if (locked) return <Lock size={18} aria-hidden="true" />;
  const g = groupOf(name ?? '');
  const Icon = isImageKind(kindOf(name ?? '')) ? ImageIcon : FileText;
  return (
    <>
      <Icon size={20} aria-hidden="true" />
      <span className="dk-tag" style={{ ['--c' as string]: g.color }}>{(extOf(name ?? '').toUpperCase() || 'FILE').slice(0, 4)}</span>
    </>
  );
}
