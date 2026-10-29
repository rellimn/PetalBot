import { describe, expect, it } from 'vitest';
import { itemValueGroups } from '../src/panel/values.ts';

describe('item text values', () => {
  it("lists the item's own values first, the command's after", () => {
    const groups = itemValueGroups('top', 'One place', {}, [], {
      rank: { kind: 'text' },
      viewer: { kind: 'text' },
    });
    expect(groups.map((group) => group.label)).toEqual(['One place', '!top', 'Variables']);
    expect(groups[0]?.nodes.map((node) => node.key)).toEqual(['rank', 'viewer']);
    expect(groups[1]?.nodes.map((node) => node.key)).toEqual(['user', 'command']);
  });
});
