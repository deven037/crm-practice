import { describe, expect, it } from 'vitest';
import { linksFor } from './ToolBoxMenu';

describe('ToolBox links by role (re-test 2026-12-10)', () => {
  const links = [
    { label: 'Fields', to: '/setup/fields/tickets' },
    { label: 'SLA', to: '/setup/sla' },
    { label: 'Help', to: '/help' },
  ];
  it('gives an admin every link', () => expect(linksFor(links, 'admin')).toEqual(links));
  it('keeps admin-only Setup pages from a rep and a viewer', () => {
    expect(linksFor(links, 'rep').map((l) => l.label)).toEqual(['SLA', 'Help']);
    expect(linksFor(links, 'viewer').map((l) => l.label)).toEqual(['SLA', 'Help']);
  });
});
